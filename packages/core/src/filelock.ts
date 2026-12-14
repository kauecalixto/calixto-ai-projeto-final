import { inTransaction } from "./db.ts";
import { ValidationError, type Context } from "./context.ts";
import { appendEvent } from "./events.ts";

export interface FileLock {
  readonly workspaceId: string;
  readonly filePath: string;
  readonly agentId: string;
  readonly acquiredAt: string;
  readonly expiresAt: string;
}

export interface AcquireLockParams {
  readonly workspaceId: string;
  readonly filePath: string;
  readonly agentId: string;
  readonly ttlSeconds?: number;
}

type LockRow = {
  workspace_id: string;
  file_path: string;
  agent_id: string;
  acquired_at: string;
  expires_at: string;
};

const toLock = (r: LockRow): FileLock => ({
  workspaceId: r.workspace_id,
  filePath: r.file_path,
  agentId: r.agent_id,
  acquiredAt: r.acquired_at,
  expiresAt: r.expires_at,
});

function normalizePath(p: string): string {
  return p.trim().replace(/\\/g, "/").toLowerCase();
}

export function acquireFileLock(ctx: Context, params: AcquireLockParams): { ok: boolean; lock?: FileLock; error?: string } {
  if (!params.filePath || params.filePath.trim().length === 0) {
    throw new ValidationError("filePath must not be empty");
  }
  if (!params.agentId || params.agentId.trim().length === 0) {
    throw new ValidationError("agentId must not be empty");
  }

  const normalized = normalizePath(params.filePath);
  const now = new Date(ctx.now());
  const ttl = params.ttlSeconds ?? 300; // 5 minutes default
  const expires = new Date(now.getTime() + ttl * 1000);
  const nowIso = now.toISOString();
  const expiresIso = expires.toISOString();

  return inTransaction(ctx.db, () => {
    // Check existing lock
    const existing = ctx.db
      .prepare("SELECT * FROM file_lock WHERE workspace_id = ? AND file_path = ?")
      .get(params.workspaceId, normalized) as LockRow | undefined;

    if (existing) {
      const existingExpires = new Date(existing.expires_at).getTime();
      const isExpired = existingExpires < now.getTime();

      if (!isExpired && existing.agent_id !== params.agentId) {
        return {
          ok: false,
          error: `File '${params.filePath}' is locked by agent '${existing.agent_id}' until ${existing.expires_at}`,
          lock: toLock(existing),
        };
      }
    }

    // Upsert lock
    ctx.db
      .prepare(
        `INSERT INTO file_lock (workspace_id, file_path, agent_id, acquired_at, expires_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(workspace_id, file_path) DO UPDATE SET
           agent_id = excluded.agent_id,
           acquired_at = excluded.acquired_at,
           expires_at = excluded.expires_at`,
      )
      .run(params.workspaceId, normalized, params.agentId, nowIso, expiresIso);

    appendEvent(ctx, {
      workspaceId: params.workspaceId,
      kind: "file_lock.acquired",
      actor: params.agentId,
      payload: { filePath: params.filePath, ttl },
    });

    const current = ctx.db
      .prepare("SELECT * FROM file_lock WHERE workspace_id = ? AND file_path = ?")
      .get(params.workspaceId, normalized) as LockRow;

    return { ok: true, lock: toLock(current) };
  });
}

export function releaseFileLock(ctx: Context, workspaceId: string, filePath: string, agentId: string): boolean {
  const normalized = normalizePath(filePath);
  const result = inTransaction(ctx.db, () => {
    const res = ctx.db
      .prepare("DELETE FROM file_lock WHERE workspace_id = ? AND file_path = ? AND agent_id = ?")
      .run(workspaceId, normalized, agentId);

    if (res.changes > 0) {
      appendEvent(ctx, {
        workspaceId,
        kind: "file_lock.released",
        actor: agentId,
        payload: { filePath },
      });
      return true;
    }
    return false;
  });
  return result;
}

export function listFileLocks(ctx: Context, workspaceId: string): FileLock[] {
  const rows = ctx.db
    .prepare("SELECT * FROM file_lock WHERE workspace_id = ? ORDER BY acquired_at DESC")
    .all(workspaceId) as LockRow[];
  return rows.map(toLock);
}

export function cleanupExpiredLocks(ctx: Context, workspaceId?: string): number {
  const nowIso = ctx.now();
  let query = "DELETE FROM file_lock WHERE expires_at < ?";
  const params: (string | number | bigint | null)[] = [nowIso];
  if (workspaceId) {
    query += " AND workspace_id = ?";
    params.push(workspaceId);
  }
  const result = ctx.db.prepare(query).run(...params);
  return Number(result.changes);
}
