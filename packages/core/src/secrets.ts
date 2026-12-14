import { NotFoundError, ValidationError, type Context } from "./context.ts";
import { appendEvent } from "./events.ts";

/**
 * Encryption is injected so the core never holds a key and never decides the platform mechanism.
 * Production on Windows: DPAPI (see dpapi.ts). Tests: an authenticated cipher with a throwaway key.
 */
export interface Encryptor {
  encrypt(plain: Buffer): Buffer;
  /** Must throw if the blob was tampered with or cannot be decrypted by this user. */
  decrypt(blob: Buffer): Buffer;
}

const NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/i;

function checkName(name: string): void {
  if (!NAME.test(name)) throw new ValidationError("secret name must be 1-64 chars of letters, digits, '.', '_' or '-'");
}

/**
 * Stores `value` encrypted. The event log records THAT a secret changed and its name, never the value.
 */
export function setSecret(ctx: Context, enc: Encryptor, name: string, value: string, actor = "user"): void {
  checkName(name);
  if (value.length === 0) throw new ValidationError("secret value must not be empty");
  const blob = enc.encrypt(Buffer.from(value, "utf8"));
  const now = ctx.now();
  ctx.db
    .prepare(
      `INSERT INTO secret (name, blob, created_at, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(name) DO UPDATE SET blob = excluded.blob, updated_at = excluded.updated_at`,
    )
    .run(name, blob, now, now);
  appendEvent(ctx, { workspaceId: null, kind: "secret.set", actor, payload: { name } });
}

export function getSecret(ctx: Context, enc: Encryptor, name: string): string {
  checkName(name);
  const row = ctx.db.prepare("SELECT blob FROM secret WHERE name = ?").get(name) as { blob: Uint8Array } | undefined;
  if (!row) throw new NotFoundError("secret", name);
  return enc.decrypt(Buffer.from(row.blob)).toString("utf8");
}

export function hasSecret(ctx: Context, name: string): boolean {
  checkName(name);
  return ctx.db.prepare("SELECT 1 AS x FROM secret WHERE name = ?").get(name) !== undefined;
}

export function deleteSecret(ctx: Context, name: string, actor = "user"): void {
  checkName(name);
  const result = ctx.db.prepare("DELETE FROM secret WHERE name = ?").run(name);
  if (result.changes === 0) throw new NotFoundError("secret", name);
  appendEvent(ctx, { workspaceId: null, kind: "secret.deleted", actor, payload: { name } });
}

/** Names only, never values. */
export function listSecretNames(ctx: Context): string[] {
  return (ctx.db.prepare("SELECT name FROM secret ORDER BY name").all() as Array<{ name: string }>).map((r) => r.name);
}
