import { createHash, randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { MIGRATIONS } from "./migrations.ts";
import type { Db } from "./db.ts";

export interface BackupManifest {
  readonly format: 1;
  readonly createdAt: string;
  readonly schemaVersion: number;
  readonly sha256: string;
  readonly bytes: number;
  /** Tables deliberately left out. Secrets are never backed up: the ciphertext is bound to this Windows user. */
  readonly excludedTables: readonly string[];
}

export interface BackupInfo {
  readonly path: string;
  readonly manifest: BackupManifest;
}

export type Verdict = { readonly ok: true } | { readonly ok: false; readonly reason: string };

const MANIFEST_SUFFIX = ".json";
const LATEST_SCHEMA = MIGRATIONS.reduce((max, m) => Math.max(max, m.version), 0);

const sha256File = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
const manifestPath = (backupPath: string) => `${backupPath}${MANIFEST_SUFFIX}`;

function writeFileAtomic(path: string, data: string): void {
  const tmp = `${path}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(tmp, data);
  renameSync(tmp, path);
}

/**
 * Consistent online snapshot (VACUUM INTO reads inside one transaction, so concurrent writers cannot tear it),
 * then secrets are stripped from the copy and the copy is checked before it is published.
 * A failed backup never leaves a partial file under its final name.
 */
export function createBackup(db: Db, dir: string, now: () => Date = () => new Date()): BackupInfo {
  mkdirSync(dir, { recursive: true });
  const stamp = now().toISOString().replace(/[-:]/g, "").replace(".", "");
  const final = join(dir, `backup-${stamp}-${randomBytes(2).toString("hex")}.db`);
  const tmp = `${final}.tmp`;
  try {
    db.prepare("VACUUM INTO ?").run(tmp);
    const copy = new DatabaseSync(tmp);
    try {
      copy.exec("PRAGMA journal_mode = DELETE"); // a single self-contained file
      copy.exec("DELETE FROM secret");
      copy.exec("VACUUM"); // rewrite so no freed page still holds secret ciphertext
      const check = copy.prepare("PRAGMA integrity_check").get() as { integrity_check: string };
      if (check.integrity_check !== "ok") throw new Error(`backup failed integrity_check: ${check.integrity_check}`);
      const version = (copy.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
      copy.close();
      const manifest: BackupManifest = {
        format: 1,
        createdAt: now().toISOString(),
        schemaVersion: version,
        sha256: sha256File(tmp),
        bytes: statSync(tmp).size,
        excludedTables: ["secret"],
      };
      renameSync(tmp, final);
      writeFileAtomic(manifestPath(final), JSON.stringify(manifest, null, 2));
      return { path: final, manifest };
    } finally {
      try {
        copy.close();
      } catch {
        // already closed
      }
    }
  } catch (error) {
    rmSync(tmp, { force: true });
    rmSync(final, { force: true });
    throw error;
  }
}

function readManifest(backupPath: string): BackupManifest | null {
  try {
    const m = JSON.parse(readFileSync(manifestPath(backupPath), "utf8")) as Partial<BackupManifest>;
    if (m.format !== 1 || typeof m.sha256 !== "string" || typeof m.schemaVersion !== "number") return null;
    return m as BackupManifest;
  } catch {
    return null;
  }
}

/** A backup is only usable if its manifest, checksum, database integrity and schema version all hold up. */
export function verifyBackup(backupPath: string): Verdict {
  const manifest = readManifest(backupPath);
  if (!manifest) return { ok: false, reason: "missing or invalid manifest" };
  if (!existsSync(backupPath)) return { ok: false, reason: "backup file missing" };
  if (sha256File(backupPath) !== manifest.sha256) return { ok: false, reason: "checksum mismatch (file was modified or damaged)" };
  if (manifest.schemaVersion > LATEST_SCHEMA) return { ok: false, reason: `backup schema v${manifest.schemaVersion} is newer than this app (v${LATEST_SCHEMA})` };
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(backupPath);
    const check = db.prepare("PRAGMA integrity_check").get() as { integrity_check: string };
    return check.integrity_check === "ok" ? { ok: true } : { ok: false, reason: "integrity_check failed" };
  } catch (error) {
    return { ok: false, reason: (error as Error).message.slice(0, 200) };
  } finally {
    try {
      db?.close();
    } catch {
      // nothing useful to do
    }
  }
}

/** Newest first. Does not verify; call verifyBackup before relying on one. */
export function listBackups(dir: string): BackupInfo[] {
  if (!existsSync(dir)) return [];
  const infos: BackupInfo[] = [];
  for (const name of readdirSync(dir)) {
    if (!/^backup-.*\.db$/.test(name)) continue;
    const path = join(dir, name);
    const manifest = readManifest(path);
    if (manifest) infos.push({ path, manifest });
  }
  return infos.sort((a, b) => (a.manifest.createdAt < b.manifest.createdAt ? 1 : a.manifest.createdAt > b.manifest.createdAt ? -1 : b.path.localeCompare(a.path)));
}

/** The newest backup that actually verifies, or null. */
export function latestValidBackup(dir: string): BackupInfo | null {
  for (const info of listBackups(dir)) if (verifyBackup(info.path).ok) return info;
  return null;
}

/** Keeps the newest `keep` backups (at least 1) and deletes the rest. Returns what was deleted. */
export function pruneBackups(dir: string, keep: number): string[] {
  const keepCount = Math.max(1, Math.floor(keep));
  const removed: string[] = [];
  for (const info of listBackups(dir).slice(keepCount)) {
    rmSync(info.path, { force: true });
    rmSync(manifestPath(info.path), { force: true });
    removed.push(info.path);
  }
  return removed;
}

/** Moves a database file and its WAL/SHM sidecars aside, keeping every byte. Returns the new main-file path. */
export function moveAside(dbPath: string, quarantineDir: string, label: string, now: () => Date = () => new Date()): string {
  mkdirSync(quarantineDir, { recursive: true });
  const stamp = now().toISOString().replace(/[-:]/g, "").replace(".", "");
  const target = join(quarantineDir, `${basename(dbPath)}.${stamp}.${label}`);
  for (const suffix of ["", "-wal", "-shm"]) {
    const from = `${dbPath}${suffix}`;
    if (!existsSync(from)) continue;
    const to = `${target}${suffix}`;
    try {
      renameSync(from, to);
    } catch {
      copyFileSync(from, to);
      rmSync(from, { force: true });
    }
  }
  return target;
}

/**
 * Restores a verified backup to `targetPath`. The caller must have closed any connection to the target.
 * An existing target is moved to the quarantine directory, never overwritten or deleted.
 * Secrets are not in backups, so the user must re-enter API keys afterwards.
 */
export function restoreBackup(options: { backupPath: string; targetPath: string; quarantineDir: string }): { replaced: string | null } {
  const verdict = verifyBackup(options.backupPath);
  if (!verdict.ok) throw new Error(`refusing to restore: ${verdict.reason}`);
  mkdirSync(dirname(options.targetPath), { recursive: true });
  const staged = `${options.targetPath}.restore-${randomBytes(4).toString("hex")}.tmp`;
  copyFileSync(options.backupPath, staged);
  try {
    const replaced = existsSync(options.targetPath) ? moveAside(options.targetPath, options.quarantineDir, "replaced") : null;
    renameSync(staged, options.targetPath);
    return { replaced };
  } catch (error) {
    rmSync(staged, { force: true });
    throw error;
  }
}

/** Hourly (by default) backups with retention. The timer never keeps the process alive. */
export function startBackupSchedule(options: {
  db: Db;
  dir: string;
  intervalMs?: number;
  keep?: number;
  onError?: (error: unknown) => void;
}): () => void {
  const run = () => {
    try {
      createBackup(options.db, options.dir);
      pruneBackups(options.dir, options.keep ?? 24);
    } catch (error) {
      options.onError?.(error);
    }
  };
  const timer = setInterval(run, options.intervalMs ?? 60 * 60 * 1000);
  timer.unref();
  return () => clearInterval(timer);
}
