import { inTransaction } from "./db.ts";
import { NotFoundError, ValidationError, type Context } from "./context.ts";
import { appendEvent } from "./events.ts";

/** Limite do JSON guardado: uma partitura é um arranjo, não um backup do workspace. */
export const MAX_PARTITURA_BYTES = 512 * 1024;

export interface PartituraNode {
  readonly kind: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly payload: Record<string, unknown>;
}

export interface PartituraConnection {
  /** Índices em `nodes`: a partitura não guarda ids de nós (eles mudam a cada restauração). */
  readonly from: number;
  readonly to: number;
  readonly kind: string;
  readonly directed: boolean;
}

export interface PartituraData {
  readonly nodes: readonly PartituraNode[];
  readonly connections: readonly PartituraConnection[];
}

export interface Partitura {
  readonly id: string;
  readonly name: string;
  readonly data: PartituraData;
  readonly createdAt: string;
  readonly updatedAt: string;
}

type Row = { id: string; name: string; data_json: string; created_at: string; updated_at: string };

const toPartitura = (r: Row): Partitura => ({
  id: r.id,
  name: r.name,
  data: JSON.parse(r.data_json) as PartituraData,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

function encode(data: PartituraData): string {
  const nodeCount = data.nodes.length;
  if (nodeCount === 0) throw new ValidationError("a partitura precisa de pelo menos um elemento");
  for (const c of data.connections) {
    if (!Number.isInteger(c.from) || !Number.isInteger(c.to) || c.from < 0 || c.to < 0 || c.from >= nodeCount || c.to >= nodeCount || c.from === c.to) {
      throw new ValidationError("conexão da partitura aponta para um elemento inexistente");
    }
  }
  const json = JSON.stringify(data);
  if (Buffer.byteLength(json, "utf8") > MAX_PARTITURA_BYTES) throw new ValidationError("partitura grande demais");
  return json;
}

export function createPartitura(ctx: Context, params: { name: string; data: PartituraData }, actor = "user"): Partitura {
  const name = params.name?.trim() ?? "";
  if (name.length === 0) throw new ValidationError("partitura name must not be empty");
  const json = encode(params.data);
  const id = ctx.newId();
  const now = ctx.now();
  return inTransaction(ctx.db, () => {
    ctx.db
      .prepare("INSERT INTO partitura (id, name, data_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
      .run(id, name, json, now, now);
    appendEvent(ctx, { workspaceId: null, kind: "partitura.created", actor, payload: { id, name, nodes: params.data.nodes.length } });
    return toPartitura(ctx.db.prepare("SELECT * FROM partitura WHERE id = ?").get(id) as Row);
  });
}

export function listPartituras(ctx: Context): Partitura[] {
  const rows = ctx.db.prepare("SELECT * FROM partitura ORDER BY updated_at DESC, rowid DESC").all() as Row[];
  return rows.map(toPartitura);
}

export function updatePartitura(
  ctx: Context,
  params: { id: string; name?: string | undefined; data?: PartituraData | undefined },
  actor = "user",
): Partitura {
  const current = ctx.db.prepare("SELECT * FROM partitura WHERE id = ?").get(params.id) as Row | undefined;
  if (!current) throw new NotFoundError("partitura", params.id);
  const name = params.name === undefined ? current.name : params.name.trim();
  if (name.length === 0) throw new ValidationError("partitura name must not be empty");
  const json = params.data === undefined ? current.data_json : encode(params.data);
  const now = ctx.now();
  return inTransaction(ctx.db, () => {
    ctx.db.prepare("UPDATE partitura SET name = ?, data_json = ?, updated_at = ? WHERE id = ?").run(name, json, now, params.id);
    appendEvent(ctx, { workspaceId: null, kind: "partitura.updated", actor, payload: { id: params.id, name } });
    return toPartitura(ctx.db.prepare("SELECT * FROM partitura WHERE id = ?").get(params.id) as Row);
  });
}

export function deletePartitura(ctx: Context, id: string, actor = "user"): void {
  const row = ctx.db.prepare("SELECT * FROM partitura WHERE id = ?").get(id) as Row | undefined;
  if (!row) throw new NotFoundError("partitura", id);
  inTransaction(ctx.db, () => {
    ctx.db.prepare("DELETE FROM partitura WHERE id = ?").run(id);
    appendEvent(ctx, { workspaceId: null, kind: "partitura.deleted", actor, payload: { id, name: row.name } });
  });
}
