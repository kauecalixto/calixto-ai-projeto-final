import { DatabaseSync } from "node:sqlite";

export type DatabaseCheck =
  | { readonly ok: true }
  | { readonly ok: false; readonly corrupt: true; readonly reason: string };

/** SQLite result codes that mean "this file is damaged", as opposed to "busy", "locked" or "no permission". */
const NOT_A_DATABASE = 26;
const CORRUPT = 11;

/**
 * Checks a database file WITHOUT trusting it. Page-level damage does not make ordinary queries fail
 * (a plain SELECT count(*) succeeded on a damaged file in our probe), so quick_check is mandatory.
 *
 * Only genuine corruption is reported as `corrupt`. Anything else (file locked by another process,
 * permission denied, disk error) is rethrown: moving a healthy-but-busy database away would be data loss.
 */
export function checkDatabaseFile(path: string): DatabaseCheck {
  let db: DatabaseSync | null = null;
  try {
    // READ-ONLY on purpose. A normal connection deletes the -wal/-shm files when it closes, and after an
    // unclean shutdown the WAL can hold committed transactions the main file does not have yet (measured:
    // main file 4 KB, WAL 832 KB, all 200 rows only in the WAL). Read-only reads the WAL and leaves it alone.
    db = new DatabaseSync(path, { readOnly: true });
    const rows = db.prepare("PRAGMA quick_check").all() as Array<{ quick_check: string }>;
    if (rows.length === 1 && rows[0]!.quick_check === "ok") return { ok: true };
    const first = rows[0]?.quick_check.split("\n").slice(0, 2).join(" | ") ?? "no result";
    return { ok: false, corrupt: true, reason: `quick_check failed: ${first}`.slice(0, 300) };
  } catch (error) {
    const code = (error as { errcode?: number }).errcode;
    if (code === NOT_A_DATABASE || code === CORRUPT) {
      return { ok: false, corrupt: true, reason: (error as Error).message.slice(0, 300) };
    }
    throw error;
  } finally {
    try {
      db?.close();
    } catch {
      // nothing useful to do
    }
  }
}
