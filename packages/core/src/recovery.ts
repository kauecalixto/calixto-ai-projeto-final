import { existsSync } from "node:fs";
import { latestValidBackup, moveAside, type BackupInfo } from "./backup.ts";
import { openDatabase, type Db } from "./db.ts";
import { checkDatabaseFile } from "./integrity.ts";
import { MIGRATIONS, type Migration } from "./migrations.ts";

export interface OpenSafeResult {
  readonly db: Db;
  /** Set when the previous database was damaged and moved aside. Nothing was deleted. */
  readonly quarantined: { readonly path: string; readonly reason: string } | null;
  /** The newest backup that verifies, offered to the user. It is NEVER restored automatically. */
  readonly suggestedBackup: BackupInfo | null;
}

/**
 * Opens the database; if the file is damaged, moves it (and its WAL/SHM) to `quarantineDir`, starts a fresh
 * database, and reports the newest valid backup so the UI can offer to restore it.
 *
 * Deliberately NOT quarantined (the error is rethrown instead): a newer schema, a locked file, a permission
 * problem. Those mean "healthy but not usable right now"; moving them away would turn a hiccup into data loss.
 */
export function openDatabaseSafe(
  path: string,
  options: { quarantineDir: string; backupDir?: string; migrations?: readonly Migration[]; now?: () => Date },
): OpenSafeResult {
  const migrations = options.migrations ?? MIGRATIONS;
  if (!existsSync(path)) return { db: openDatabase(path, migrations), quarantined: null, suggestedBackup: null };

  const check = checkDatabaseFile(path);
  if (check.ok) return { db: openDatabase(path, migrations), quarantined: null, suggestedBackup: null };

  const moved = moveAside(path, options.quarantineDir, "corrupt", options.now);
  return {
    db: openDatabase(path, migrations),
    quarantined: { path: moved, reason: check.reason },
    suggestedBackup: options.backupDir ? latestValidBackup(options.backupDir) : null,
  };
}
