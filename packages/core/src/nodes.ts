import { inTransaction } from "./db.ts";
import { NotFoundError, ValidationError, type Context } from "./context.ts";
import { CONNECTION_KINDS, NODE_KINDS } from "./migrations.ts";

export type NodeKind = (typeof NODE_KINDS)[number];
export type ConnectionKind = (typeof CONNECTION_KINDS)[number];

export interface CanvasNode {
  readonly id: string;
  readonly workspaceId: string;
  readonly kind: NodeKind;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly z: number;
  readonly locked: boolean;
  readonly redacted: boolean;
  readonly groupId: string | null;
  readonly payload: unknown;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface NodeInput {
  readonly kind: NodeKind;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly z?: number;
  readonly payload?: unknown;
}

export type NodePatch = Partial<
  Pick<CanvasNode, "x" | "y" | "w" | "h" | "z" | "locked" | "redacted" | "groupId" | "payload">
>;

export interface Connection {
  readonly id: string;
  readonly workspaceId: string;
  readonly from: string;
  readonly to: string;
  readonly kind: ConnectionKind;
  readonly directed: boolean;
  readonly policy: unknown;
  readonly createdAt: string;
}

export interface ConnectionInput {
  readonly from: string;
  readonly to: string;
  readonly kind: ConnectionKind;
  readonly directed?: boolean;
  readonly policy?: unknown;
}

type NodeRow = {
  id: string; workspace_id: string; kind: NodeKind; x: number; y: number; w: number; h: number;
  z: number; locked: number; redacted: number; group_id: string | null; payload_json: string;
  created_at: string; updated_at: string;
};

type ConnectionRow = {
  id: string; workspace_id: string; from_node: string; to_node: string; kind: ConnectionKind;
  directed: number; policy_json: string; created_at: string;
};

const toNode = (r: NodeRow): CanvasNode => ({
  id: r.id, workspaceId: r.workspace_id, kind: r.kind, x: r.x, y: r.y, w: r.w, h: r.h, z: r.z,
  locked: r.locked === 1, redacted: r.redacted === 1, groupId: r.group_id,
  payload: JSON.parse(r.payload_json) as unknown, createdAt: r.created_at, updatedAt: r.updated_at,
});

const toConnection = (r: ConnectionRow): Connection => ({
  id: r.id, workspaceId: r.workspace_id, from: r.from_node, to: r.to_node, kind: r.kind,
  directed: r.directed === 1, policy: JSON.parse(r.policy_json) as unknown, createdAt: r.created_at,
});

function assertFiniteBox(box: { x?: number; y?: number; w?: number; h?: number }): void {
  for (const key of ["x", "y", "w", "h"] as const) {
    const value = box[key];
    if (value !== undefined && !Number.isFinite(value)) throw new ValidationError(`${key} must be a finite number`);
  }
  if (box.w !== undefined && box.w <= 0) throw new ValidationError("w must be > 0");
  if (box.h !== undefined && box.h <= 0) throw new ValidationError("h must be > 0");
}

/** Every function takes the workspace id and scopes its SQL by it: an id from another workspace is simply "not found". */
export function addNode(ctx: Context, workspaceId: string, input: NodeInput): CanvasNode {
  if (!(NODE_KINDS as readonly string[]).includes(input.kind)) throw new ValidationError(`unknown node kind: ${input.kind}`);
  assertFiniteBox(input);
  const id = ctx.newId();
  const now = ctx.now();
  try {
    ctx.db
      .prepare(
        `INSERT INTO node (id, workspace_id, kind, x, y, w, h, z, payload_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, workspaceId, input.kind, input.x, input.y, input.w, input.h, input.z ?? 0,
        JSON.stringify(input.payload ?? {}), now, now);
  } catch (error) {
    if (isForeignKeyError(error)) throw new NotFoundError("workspace", workspaceId);
    throw error;
  }
  return getNode(ctx, workspaceId, id);
}

export function getNode(ctx: Context, workspaceId: string, nodeId: string): CanvasNode {
  const row = ctx.db
    .prepare("SELECT * FROM node WHERE workspace_id = ? AND id = ?")
    .get(workspaceId, nodeId) as NodeRow | undefined;
  if (!row) throw new NotFoundError("node", nodeId);
  return toNode(row);
}

export function listNodes(ctx: Context, workspaceId: string): CanvasNode[] {
  const rows = ctx.db
    .prepare("SELECT * FROM node WHERE workspace_id = ? ORDER BY z, created_at, id")
    .all(workspaceId) as NodeRow[];
  return rows.map(toNode);
}

export function updateNode(ctx: Context, workspaceId: string, nodeId: string, patch: NodePatch): CanvasNode {
  assertFiniteBox(patch);
  const current = getNode(ctx, workspaceId, nodeId);
  // A locked node only accepts the patch that unlocks it.
  if (current.locked && patch.locked !== false) throw new ValidationError(`node is locked: ${nodeId}`);
  const next = { ...current, ...patch };
  ctx.db
    .prepare(
      `UPDATE node SET x = ?, y = ?, w = ?, h = ?, z = ?, locked = ?, redacted = ?, group_id = ?,
         payload_json = ?, updated_at = ? WHERE workspace_id = ? AND id = ?`,
    )
    .run(next.x, next.y, next.w, next.h, next.z, next.locked ? 1 : 0, next.redacted ? 1 : 0,
      next.groupId, JSON.stringify(next.payload ?? {}), ctx.now(), workspaceId, nodeId);
  return getNode(ctx, workspaceId, nodeId);
}

export function deleteNode(ctx: Context, workspaceId: string, nodeId: string): void {
  const result = ctx.db.prepare("DELETE FROM node WHERE workspace_id = ? AND id = ?").run(workspaceId, nodeId);
  if (result.changes === 0) throw new NotFoundError("node", nodeId);
}

function hasDirectedPath(
  ctx: Context,
  workspaceId: string,
  current: string,
  target: string,
  kind: ConnectionKind,
  visited: Set<string> = new Set(),
): boolean {
  if (current === target) return true;
  if (visited.has(current)) return false;
  visited.add(current);

  const outgoing = ctx.db
    .prepare("SELECT to_node FROM connection WHERE workspace_id = ? AND from_node = ? AND kind = ? AND directed = 1")
    .all(workspaceId, current, kind) as Array<{ to_node: string }>;

  for (const edge of outgoing) {
    if (hasDirectedPath(ctx, workspaceId, edge.to_node, target, kind, visited)) {
      return true;
    }
  }
  return false;
}

export function connect(ctx: Context, workspaceId: string, input: ConnectionInput): Connection {
  if (!(CONNECTION_KINDS as readonly string[]).includes(input.kind)) throw new ValidationError(`unknown connection kind: ${input.kind}`);
  if (input.from === input.to) throw new ValidationError("a node cannot connect to itself");
  // Both ends must live in this workspace; surface a clear error instead of a raw FK failure.
  getNode(ctx, workspaceId, input.from);
  getNode(ctx, workspaceId, input.to);

  const isDirected = input.directed ?? true;

  // Prevent duplicate connections (same workspace, from, to, kind)
  const existing = ctx.db
    .prepare(
      `SELECT id FROM connection 
       WHERE workspace_id = ? 
         AND kind = ? 
         AND ((from_node = ? AND to_node = ?) OR (? = 0 AND from_node = ? AND to_node = ?))`,
    )
    .get(workspaceId, input.kind, input.from, input.to, isDirected ? 1 : 0, input.to, input.from);
  if (existing) {
    throw new ValidationError(`connection already exists between '${input.from}' and '${input.to}' of kind '${input.kind}'`);
  }

  // Prevent circular dependencies for directed 'dep' connections
  if (input.kind === "dep" && isDirected) {
    if (hasDirectedPath(ctx, workspaceId, input.to, input.from, "dep")) {
      throw new ValidationError(`circular dependency detected: adding 'dep' from '${input.from}' to '${input.to}' creates a cycle`);
    }
  }

  const id = ctx.newId();
  ctx.db
    .prepare(
      `INSERT INTO connection (id, workspace_id, from_node, to_node, kind, directed, policy_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(id, workspaceId, input.from, input.to, input.kind, isDirected ? 1 : 0,
      JSON.stringify(input.policy ?? {}), ctx.now());
  return getConnection(ctx, workspaceId, id);
}

export function getConnection(ctx: Context, workspaceId: string, connectionId: string): Connection {
  const row = ctx.db
    .prepare("SELECT * FROM connection WHERE workspace_id = ? AND id = ?")
    .get(workspaceId, connectionId) as ConnectionRow | undefined;
  if (!row) throw new NotFoundError("connection", connectionId);
  return toConnection(row);
}

export function listConnections(ctx: Context, workspaceId: string): Connection[] {
  const rows = ctx.db
    .prepare("SELECT * FROM connection WHERE workspace_id = ? ORDER BY created_at, id")
    .all(workspaceId) as ConnectionRow[];
  return rows.map(toConnection);
}

export function disconnect(ctx: Context, workspaceId: string, connectionId: string): void {
  const result = ctx.db.prepare("DELETE FROM connection WHERE workspace_id = ? AND id = ?").run(workspaceId, connectionId);
  if (result.changes === 0) throw new NotFoundError("connection", connectionId);
}

/** Moves a set of nodes as one atomic change (one undo step later on). */
export function moveNodes(ctx: Context, workspaceId: string, moves: ReadonlyArray<{ id: string; x: number; y: number }>): void {
  inTransaction(ctx.db, () => {
    for (const move of moves) updateNode(ctx, workspaceId, move.id, { x: move.x, y: move.y });
  });
}

function isForeignKeyError(error: unknown): boolean {
  return error instanceof Error && /FOREIGN KEY constraint failed/i.test(error.message);
}
