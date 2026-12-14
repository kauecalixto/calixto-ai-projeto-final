import { ValidationError, type Context } from "./context.ts";

const MAX_BYTES = 64 * 1024;

/** Configurações do Language Engine como JSON (quem valida o conteúdo é o pacote de idiomas). null = nunca salvas. */
export function getLanguageSettingsJson(ctx: Context): string | null {
  const row = ctx.db.prepare("SELECT value_json FROM language_settings WHERE id = 1").get() as { value_json: string } | undefined;
  return row?.value_json ?? null;
}

export function setLanguageSettingsJson(ctx: Context, json: string): void {
  if (typeof json !== "string" || Buffer.byteLength(json, "utf8") > MAX_BYTES) {
    throw new ValidationError("language settings too large");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new ValidationError("language settings must be valid JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new ValidationError("language settings must be an object");
  ctx.db
    .prepare(
      `INSERT INTO language_settings (id, value_json, updated_at) VALUES (1, ?, ?)
       ON CONFLICT(id) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
    )
    .run(json, ctx.now());
}
