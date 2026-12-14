import { inTransaction } from "./db.ts";
import { NotFoundError, ValidationError, type Context } from "./context.ts";
import { appendEvent } from "./events.ts";

export interface CustomRole {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly systemPrompt: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CreateCustomRoleParams {
  readonly name: string;
  readonly description?: string | undefined;
  readonly systemPrompt?: string | undefined;
}

type CustomRoleRow = {
  id: string;
  name: string;
  description: string;
  system_prompt: string;
  created_at: string;
  updated_at: string;
};

const toRole = (r: CustomRoleRow): CustomRole => ({
  id: r.id,
  name: r.name,
  description: r.description,
  systemPrompt: r.system_prompt,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export function createCustomRole(ctx: Context, params: CreateCustomRoleParams, actor = "user"): CustomRole {
  const name = params.name?.trim() ?? "";
  if (name.length === 0) throw new ValidationError("role name must not be empty");
  const systemPrompt = params.systemPrompt?.trim() ?? "";
  const description = params.description?.trim() || systemPrompt.slice(0, 90) || "Responsabilidade personalizada";
  const id = `custom-${ctx.newId()}`;
  const now = ctx.now();

  return inTransaction(ctx.db, () => {
    ctx.db
      .prepare(
        `INSERT INTO custom_role (id, name, description, system_prompt, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(id, name, description, systemPrompt, now, now);
    appendEvent(ctx, { workspaceId: null, kind: "role.created", actor, payload: { id, name } });
    return toRole(ctx.db.prepare("SELECT * FROM custom_role WHERE id = ?").get(id) as CustomRoleRow);
  });
}

/** Newest first (ties in the same millisecond break by insertion order, never by the random id). */
export function listCustomRoles(ctx: Context): CustomRole[] {
  const rows = ctx.db
    .prepare("SELECT * FROM custom_role ORDER BY created_at DESC, rowid DESC")
    .all() as CustomRoleRow[];
  return rows.map(toRole);
}

export function deleteCustomRole(ctx: Context, id: string, actor = "user"): void {
  const row = ctx.db.prepare("SELECT * FROM custom_role WHERE id = ?").get(id) as CustomRoleRow | undefined;
  if (!row) throw new NotFoundError("role", id);
  inTransaction(ctx.db, () => {
    ctx.db.prepare("DELETE FROM custom_role WHERE id = ?").run(id);
    appendEvent(ctx, { workspaceId: null, kind: "role.deleted", actor, payload: { id, name: row.name } });
  });
}
