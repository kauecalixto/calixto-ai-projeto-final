import { inTransaction } from "./db.ts";
import { NotFoundError, ValidationError, type Context } from "./context.ts";
import { appendEvent } from "./events.ts";

/** Preset de agente criado pelo usuário (executável + argumentos). Sem variáveis de ambiente: nada de segredo aqui. */
export interface CustomPreset {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly executable: string;
  readonly args: string[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CreateCustomPresetParams {
  readonly name: string;
  readonly description?: string | undefined;
  readonly executable: string;
  readonly args?: readonly string[] | undefined;
}

export const PRESET_LIMITS = { maxPresets: 100, maxArgs: 50, maxArgLength: 500, maxExecutable: 260 } as const;

// O comando é digitado num terminal: só caracteres que nenhum shell (PowerShell/cmd/bash) trata como comando extra.
const EXECUTABLE_RE = /^[A-Za-z0-9_.:\\/-]+$/;
const ARG_FORBIDDEN_RE = /[\u0000-\u001f\u007f&|;<>`$()^%"']|\.\.[\\/]/;

type Row = {
  id: string;
  name: string;
  description: string;
  executable: string;
  args_json: string;
  created_at: string;
  updated_at: string;
};

function parseArgs(json: string): string[] {
  try {
    const v: unknown = JSON.parse(json);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return []; // linha corrompida não derruba a lista
  }
}

const toPreset = (r: Row): CustomPreset => ({
  id: r.id,
  name: r.name,
  description: r.description,
  executable: r.executable,
  args: parseArgs(r.args_json),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export function createCustomPreset(ctx: Context, params: CreateCustomPresetParams, actor = "user"): CustomPreset {
  const name = params.name?.trim() ?? "";
  if (name.length === 0) throw new ValidationError("preset name must not be empty");
  if (name.length > 100) throw new ValidationError("preset name too long");
  const executable = params.executable?.trim() ?? "";
  if (executable.length === 0) throw new ValidationError("executable must not be empty");
  if (executable.length > PRESET_LIMITS.maxExecutable || !EXECUTABLE_RE.test(executable) || /\.\.[\\/]/.test(executable)) {
    throw new ValidationError("executable has characters that are not allowed (use a name or a path without spaces)");
  }
  const args = [...(params.args ?? [])].map((a) => String(a).trim()).filter((a) => a.length > 0);
  if (args.length > PRESET_LIMITS.maxArgs) throw new ValidationError("too many arguments");
  for (const a of args) {
    if (a.length > PRESET_LIMITS.maxArgLength || ARG_FORBIDDEN_RE.test(a)) {
      throw new ValidationError("argument has characters that are not allowed");
    }
  }
  const description = params.description?.trim().slice(0, 500) || "Preset personalizado";
  const id = `custom-${ctx.newId()}`;
  const now = ctx.now();

  return inTransaction(ctx.db, () => {
    const total = (ctx.db.prepare("SELECT COUNT(*) AS n FROM custom_preset").get() as { n: number }).n;
    if (total >= PRESET_LIMITS.maxPresets) throw new ValidationError("too many custom presets");
    ctx.db
      .prepare(
        `INSERT INTO custom_preset (id, name, description, executable, args_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, name, description, executable, JSON.stringify(args), now, now);
    appendEvent(ctx, { workspaceId: null, kind: "preset.created", actor, payload: { id, name } });
    return toPreset(ctx.db.prepare("SELECT * FROM custom_preset WHERE id = ?").get(id) as Row);
  });
}

/** Mais novo primeiro (empate no mesmo milissegundo desempata pela ordem de inserção). */
export function listCustomPresets(ctx: Context): CustomPreset[] {
  const rows = ctx.db.prepare("SELECT * FROM custom_preset ORDER BY created_at DESC, rowid DESC").all() as Row[];
  return rows.map(toPreset);
}

export function deleteCustomPreset(ctx: Context, id: string, actor = "user"): void {
  const row = ctx.db.prepare("SELECT * FROM custom_preset WHERE id = ?").get(id) as Row | undefined;
  if (!row) throw new NotFoundError("preset", id);
  inTransaction(ctx.db, () => {
    ctx.db.prepare("DELETE FROM custom_preset WHERE id = ?").run(id);
    appendEvent(ctx, { workspaceId: null, kind: "preset.deleted", actor, payload: { id, name: row.name } });
  });
}
