import { ValidationError, type Context } from "./context.ts";
import { getWorkspace } from "./workspaces.ts";

/** Only these keys can be stored. A UI bug cannot turn this table into a dumping ground. */
export const APP_STATE_KEYS = ["activeWorkspaceId"] as const;
export type AppStateKey = (typeof APP_STATE_KEYS)[number];

function checkKey(key: string): asserts key is AppStateKey {
  if (!(APP_STATE_KEYS as readonly string[]).includes(key)) throw new ValidationError(`unknown app state key: ${key}`);
}

export function getAppState(ctx: Context, key: string): string | null {
  checkKey(key);
  const row = ctx.db.prepare("SELECT value_json FROM app_state WHERE key = ?").get(key) as { value_json: string } | undefined;
  if (!row) return null;
  const value = JSON.parse(row.value_json) as unknown;
  return typeof value === "string" ? value : null;
}

/**
 * `null` clears the key. `activeWorkspaceId` must name a workspace that exists, so a stale id can never be saved.
 * (An id that is later deleted is handled on read: see resolveActiveWorkspaceId.)
 */
export function setAppState(ctx: Context, key: string, value: string | null): void {
  checkKey(key);
  if (value === null) {
    ctx.db.prepare("DELETE FROM app_state WHERE key = ?").run(key);
    return;
  }
  if (key === "activeWorkspaceId") getWorkspace(ctx, value); // throws NotFoundError for an unknown id
  ctx.db
    .prepare(
      `INSERT INTO app_state (key, value_json, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
    )
    .run(key, JSON.stringify(value), ctx.now());
}

/**
 * The workspace to open at startup: the saved one if it still exists and is not archived, otherwise the first
 * visible workspace, otherwise null. Never throws because of a stale saved id.
 */
export function resolveActiveWorkspaceId(ctx: Context): string | null {
  const saved = getAppState(ctx, "activeWorkspaceId");
  if (saved) {
    const row = ctx.db.prepare("SELECT 1 AS x FROM workspace WHERE id = ? AND archived = 0").get(saved);
    if (row) return saved;
  }
  const first = ctx.db.prepare("SELECT id FROM workspace WHERE archived = 0 ORDER BY sort_order, created_at, id LIMIT 1").get() as { id: string } | undefined;
  return first?.id ?? null;
}
