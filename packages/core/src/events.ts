import type { Context } from "./context.ts";

export interface EventInput {
  /** null = global event, not tied to any workspace */
  readonly workspaceId: string | null;
  readonly kind: string;
  readonly actor: string;
  readonly taskId?: string;
  readonly payload?: unknown;
}

export interface EventRecord {
  readonly id: number;
  readonly workspaceId: string | null;
  readonly ts: string;
  readonly kind: string;
  readonly actor: string;
  readonly taskId: string | null;
  readonly payload: unknown;
}

type EventRow = {
  id: number;
  workspace_id: string | null;
  ts: string;
  kind: string;
  actor: string;
  task_id: string | null;
  payload_json: string;
};

/** Append-only log. There is deliberately no update or delete API. */
export function appendEvent(ctx: Context, input: EventInput): number {
  const result = ctx.db
    .prepare(
      `INSERT INTO event (workspace_id, ts, kind, actor, task_id, payload_json)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.workspaceId,
      ctx.now(),
      input.kind,
      input.actor,
      input.taskId ?? null,
      JSON.stringify(input.payload ?? {}),
    );
  return Number(result.lastInsertRowid);
}

export function listEvents(
  ctx: Context,
  workspaceId: string,
  options: { afterId?: number; limit?: number } = {},
): EventRecord[] {
  const rows = ctx.db
    .prepare(
      `SELECT id, workspace_id, ts, kind, actor, task_id, payload_json
       FROM event WHERE workspace_id = ? AND id > ? ORDER BY id LIMIT ?`,
    )
    .all(workspaceId, options.afterId ?? 0, options.limit ?? 1000) as EventRow[];
  return rows.map((r) => ({
    id: r.id,
    workspaceId: r.workspace_id,
    ts: r.ts,
    kind: r.kind,
    actor: r.actor,
    taskId: r.task_id,
    payload: JSON.parse(r.payload_json) as unknown,
  }));
}
