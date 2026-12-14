import { inTransaction } from "./db.ts";
import { NotFoundError, ValidationError, type Context } from "./context.ts";
import { appendEvent } from "./events.ts";

export interface Workspace {
  readonly id: string;
  readonly name: string;
  readonly archived: boolean;
  readonly sortOrder: number;
  readonly camera: { readonly x: number; readonly y: number; readonly zoom: number };
  readonly settings: unknown;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface StorageUsage {
  readonly nodes: number;
  readonly connections: number;
  readonly events: number;
  /** Approximate: sum of stored JSON text lengths, not file size. */
  readonly approxBytes: number;
}

type WorkspaceRow = {
  id: string; name: string; archived: number; sort_order: number; camera_x: number; camera_y: number;
  camera_zoom: number; settings_json: string; created_at: string; updated_at: string;
};

const toWorkspace = (r: WorkspaceRow): Workspace => ({
  id: r.id, name: r.name, archived: r.archived === 1, sortOrder: r.sort_order,
  camera: { x: r.camera_x, y: r.camera_y, zoom: r.camera_zoom },
  settings: JSON.parse(r.settings_json) as unknown, createdAt: r.created_at, updatedAt: r.updated_at,
});

function cleanName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length === 0) throw new ValidationError("workspace name must not be empty");
  if (trimmed.length > 200) throw new ValidationError("workspace name must be at most 200 characters");
  return trimmed;
}

/** No limit on how many workspaces exist: the only bound is the machine (FR-001, FR-015). */
export function createWorkspace(ctx: Context, name: string, actor = "user", settings: { directory?: string } = {}): Workspace {
  const clean = cleanName(name);
  return inTransaction(ctx.db, () => {
    const id = ctx.newId();
    const now = ctx.now();
    const next = ctx.db.prepare("SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM workspace").get() as { n: number };
    ctx.db
      .prepare("INSERT INTO workspace (id, name, sort_order, settings_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(id, clean, next.n, JSON.stringify(settings), now, now);
    appendEvent(ctx, { workspaceId: id, kind: "workspace.created", actor, payload: { name: clean } });
    return getWorkspace(ctx, id);
  });
}

export function getWorkspace(ctx: Context, id: string): Workspace {
  const row = ctx.db.prepare("SELECT * FROM workspace WHERE id = ?").get(id) as WorkspaceRow | undefined;
  if (!row) throw new NotFoundError("workspace", id);
  return toWorkspace(row);
}

const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase();

/** Accent- and case-insensitive name search (pt-BR friendly). Archived workspaces are hidden unless asked for. */
export function listWorkspaces(
  ctx: Context,
  options: { query?: string; includeArchived?: boolean } = {},
): Workspace[] {
  const rows = ctx.db
    .prepare("SELECT * FROM workspace WHERE (? = 1 OR archived = 0) ORDER BY sort_order, created_at, id")
    .all(options.includeArchived ? 1 : 0) as WorkspaceRow[];
  const needle = options.query ? fold(options.query.trim()) : "";
  return rows.map(toWorkspace).filter((w) => needle === "" || fold(w.name).includes(needle));
}

export function renameWorkspace(ctx: Context, id: string, name: string, actor = "user"): Workspace {
  const clean = cleanName(name);
  return inTransaction(ctx.db, () => {
    const result = ctx.db.prepare("UPDATE workspace SET name = ?, updated_at = ? WHERE id = ?").run(clean, ctx.now(), id);
    if (result.changes === 0) throw new NotFoundError("workspace", id);
    appendEvent(ctx, { workspaceId: id, kind: "workspace.renamed", actor, payload: { name: clean } });
    return getWorkspace(ctx, id);
  });
}

/** Define (ou troca) a pasta do projeto: ela é a raiz da árvore de arquivos e o diretório padrão dos terminais. */
export function setWorkspaceDirectory(ctx: Context, id: string, directory: string, actor = "user"): Workspace {
  return inTransaction(ctx.db, () => {
    const current = getWorkspace(ctx, id);
    const base = current.settings && typeof current.settings === "object" ? (current.settings as Record<string, unknown>) : {};
    ctx.db.prepare("UPDATE workspace SET settings_json = ?, updated_at = ? WHERE id = ?").run(JSON.stringify({ ...base, directory }), ctx.now(), id);
    appendEvent(ctx, { workspaceId: id, kind: "workspace.directory", actor, payload: { directory } });
    return getWorkspace(ctx, id);
  });
}

export function setArchived(ctx: Context, id: string, archived: boolean, actor = "user"): Workspace {
  return inTransaction(ctx.db, () => {
    const result = ctx.db.prepare("UPDATE workspace SET archived = ?, updated_at = ? WHERE id = ?").run(archived ? 1 : 0, ctx.now(), id);
    if (result.changes === 0) throw new NotFoundError("workspace", id);
    appendEvent(ctx, { workspaceId: id, kind: archived ? "workspace.archived" : "workspace.unarchived", actor });
    return getWorkspace(ctx, id);
  });
}

export function reorderWorkspaces(ctx: Context, orderedIds: readonly string[]): void {
  inTransaction(ctx.db, () => {
    const update = ctx.db.prepare("UPDATE workspace SET sort_order = ? WHERE id = ?");
    orderedIds.forEach((id, index) => {
      if (update.run(index, id).changes === 0) throw new NotFoundError("workspace", id);
    });
  });
}

/** Camera is saved per workspace. Zoom is validated to the supported range [0.1, 3]. */
export function setCamera(ctx: Context, id: string, camera: { x: number; y: number; zoom: number }): void {
  if (![camera.x, camera.y, camera.zoom].every(Number.isFinite)) throw new ValidationError("camera values must be finite numbers");
  if (camera.zoom < 0.1 || camera.zoom > 3) throw new ValidationError("zoom must be between 0.1 and 3");
  const result = ctx.db
    .prepare("UPDATE workspace SET camera_x = ?, camera_y = ?, camera_zoom = ?, updated_at = ? WHERE id = ?")
    .run(camera.x, camera.y, camera.zoom, ctx.now(), id);
  if (result.changes === 0) throw new NotFoundError("workspace", id);
}

/**
 * Independent copy: new ids everywhere, group references and connections remapped.
 * Events are NOT copied — the copy starts with its own history.
 */
export function duplicateWorkspace(ctx: Context, sourceId: string, actor = "user"): Workspace {
  return inTransaction(ctx.db, () => {
    const source = getWorkspace(ctx, sourceId);
    const copyId = ctx.newId();
    const now = ctx.now();
    const next = ctx.db.prepare("SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM workspace").get() as { n: number };
    ctx.db
      .prepare(
        `INSERT INTO workspace (id, name, sort_order, camera_x, camera_y, camera_zoom, settings_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(copyId, `${source.name} (cópia)`, next.n, source.camera.x, source.camera.y, source.camera.zoom,
        JSON.stringify(source.settings), now, now);

    type N = { id: string; kind: string; x: number; y: number; w: number; h: number; z: number; locked: number; redacted: number; group_id: string | null; payload_json: string };
    const nodes = ctx.db.prepare("SELECT * FROM node WHERE workspace_id = ? ORDER BY created_at, id").all(sourceId) as N[];
    const idMap = new Map<string, string>(nodes.map((n) => [n.id, ctx.newId()]));
    const insertNode = ctx.db.prepare(
      `INSERT INTO node (id, workspace_id, kind, x, y, w, h, z, locked, redacted, group_id, payload_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const n of nodes) {
      insertNode.run(idMap.get(n.id)!, copyId, n.kind, n.x, n.y, n.w, n.h, n.z, n.locked, n.redacted,
        n.group_id === null ? null : (idMap.get(n.group_id) ?? null), n.payload_json, now, now);
    }

    type C = { from_node: string; to_node: string; kind: string; directed: number; policy_json: string };
    const conns = ctx.db.prepare("SELECT * FROM connection WHERE workspace_id = ? ORDER BY created_at, id").all(sourceId) as C[];
    const insertConn = ctx.db.prepare(
      `INSERT INTO connection (id, workspace_id, from_node, to_node, kind, directed, policy_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const c of conns) {
      insertConn.run(ctx.newId(), copyId, idMap.get(c.from_node)!, idMap.get(c.to_node)!, c.kind, c.directed, c.policy_json, now);
    }

    type A = { id: string; node_id: string; name: string; role: string; adapter: string; provider: string; model: string; system_prompt: string; cwd: string; policy_json: string; state: string };
    const agents = ctx.db.prepare("SELECT * FROM agent WHERE workspace_id = ? ORDER BY created_at, id").all(sourceId) as A[];
    const insertAgent = ctx.db.prepare(
      `INSERT INTO agent (id, workspace_id, node_id, name, role, adapter, provider, model, system_prompt, cwd, policy_json, state, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const a of agents) {
      const newNodeId = idMap.get(a.node_id);
      if (newNodeId) {
        insertAgent.run(ctx.newId(), copyId, newNodeId, a.name, a.role, a.adapter, a.provider, a.model, a.system_prompt, a.cwd, a.policy_json, a.state, now, now);
      }
    }

    appendEvent(ctx, { workspaceId: copyId, kind: "workspace.duplicated", actor, payload: { from: sourceId } });
    return getWorkspace(ctx, copyId);
  });
}

/** Deleting removes the workspace and everything under it; a global event records that it happened. */
export function deleteWorkspace(ctx: Context, id: string, actor = "user"): void {
  inTransaction(ctx.db, () => {
    const ws = getWorkspace(ctx, id);
    ctx.db.prepare("DELETE FROM workspace WHERE id = ?").run(id);
    appendEvent(ctx, { workspaceId: null, kind: "workspace.deleted", actor, payload: { id, name: ws.name } });
  });
}

export function storageUsage(ctx: Context, id: string): StorageUsage {
  getWorkspace(ctx, id);
  const one = (sql: string) => ctx.db.prepare(sql).get(id) as { c: number; b: number };
  const nodes = one("SELECT count(*) c, COALESCE(sum(length(payload_json)), 0) b FROM node WHERE workspace_id = ?");
  const conns = one("SELECT count(*) c, COALESCE(sum(length(policy_json)), 0) b FROM connection WHERE workspace_id = ?");
  const events = one("SELECT count(*) c, COALESCE(sum(length(payload_json)), 0) b FROM event WHERE workspace_id = ?");
  return { nodes: nodes.c, connections: conns.c, events: events.c, approxBytes: nodes.b + conns.b + events.b };
}
