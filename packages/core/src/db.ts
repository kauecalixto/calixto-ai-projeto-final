import { DatabaseSync } from "node:sqlite";
import { MIGRATIONS, type Migration } from "./migrations.ts";

export type Db = DatabaseSync;

export class SchemaTooNewError extends Error {
  constructor(found: number, supported: number) {
    super(`database schema v${found} is newer than this app supports (v${supported})`);
    this.name = "SchemaTooNewError";
  }
}

/**
 * Opens (or creates) the database, applies pending migrations and returns it.
 * WAL + synchronous=NORMAL: a process crash never corrupts the file or loses a
 * committed transaction; only a power loss can drop the most recent commits.
 */
export function openDatabase(path: string, migrations: readonly Migration[] = MIGRATIONS): Db {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("PRAGMA synchronous = NORMAL");
  db.exec("PRAGMA busy_timeout = 5000");
  try {
    migrate(db, migrations);
  } catch (error) {
    db.close();
    throw error;
  }
  return db;
}

export function schemaVersion(db: Db): number {
  const row = db.prepare("PRAGMA user_version").get() as { user_version: number };
  return row.user_version;
}

export function migrate(db: Db, migrations: readonly Migration[]): void {
  const current = schemaVersion(db);
  const latest = migrations.reduce((max, m) => Math.max(max, m.version), 0);
  if (current > latest) throw new SchemaTooNewError(current, latest);
  const pending = migrations
    .filter((m) => m.version > current)
    .sort((a, b) => a.version - b.version);
  for (const migration of pending) {
    // One transaction per migration: the schema change and the version bump
    // commit together or not at all.
    inTransaction(db, () => {
      for (const statement of migration.up) db.exec(statement);
      db.exec(`PRAGMA user_version = ${migration.version}`);
    });
  }
}

const depth = new WeakMap<Db, number>();

/** Runs `fn` atomically. Nested calls become savepoints. */
export function inTransaction<T>(db: Db, fn: () => T): T {
  const level = depth.get(db) ?? 0;
  const savepoint = `sp_${level}`;
  db.exec(level === 0 ? "BEGIN IMMEDIATE" : `SAVEPOINT ${savepoint}`);
  depth.set(db, level + 1);
  try {
    const result = fn();
    db.exec(level === 0 ? "COMMIT" : `RELEASE ${savepoint}`);
    return result;
  } catch (error) {
    if (level === 0) db.exec("ROLLBACK");
    else db.exec(`ROLLBACK TO ${savepoint}; RELEASE ${savepoint}`);
    throw error;
  } finally {
    depth.set(db, level);
  }
}
