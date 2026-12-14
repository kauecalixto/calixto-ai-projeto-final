import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  SchemaTooNewError, addNode, checkDatabaseFile, createBackup, createContext, createWorkspace, listWorkspaces,
  MIGRATIONS, openDatabase, openDatabaseSafe, type Migration,
} from "../src/index.ts";
import { flipByte, makeTempDir, removeDir } from "./helpers.ts";

const dirs: string[] = [];
const tmp = () => {
  const d = makeTempDir("calixto-recovery-");
  dirs.push(d);
  return d;
};
afterEach(() => {
  while (dirs.length) removeDir(dirs.pop()!);
});

const sha = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

/** A real database with enough rows to span many pages, closed cleanly (so no WAL is left behind). */
function bigDatabase(path: string): void {
  const db = openDatabase(path);
  const ctx = createContext(db);
  const ws = createWorkspace(ctx, "grande");
  db.exec("BEGIN");
  for (let i = 0; i < 2500; i++) addNode(ctx, ws.id, { kind: "note", x: i, y: i, w: 10, h: 10, payload: { i, pad: "y".repeat(80) } });
  db.exec("COMMIT");
  db.close();
}

/** Damage page contents but leave the header intact, as a bad sector would. */
function damagePages(path: string): void {
  const bytes = readFileSync(path);
  for (let off = 8192; off < bytes.length - 4096; off += 4096) bytes.fill(0xff, off + 100, off + 200);
  writeFileSync(path, bytes);
}

describe("AC-008.4 corruption: quarantine, never delete", () => {
  it("a file that is not a database is quarantined byte-for-byte and a fresh database opens", () => {
    const dir = tmp();
    const path = join(dir, "app.db");
    writeFileSync(path, Buffer.from("this was a database once ".repeat(300)));
    const original = sha(path);

    const result = openDatabaseSafe(path, { quarantineDir: join(dir, "q") });
    expect(result.quarantined).not.toBeNull();
    expect(result.quarantined!.reason).toMatch(/not a database/i);
    expect(sha(result.quarantined!.path)).toBe(original); // nothing was lost or altered
    expect(listWorkspaces(createContext(result.db))).toEqual([]); // fresh and usable
    createWorkspace(createContext(result.db), "recomeço");
    result.db.close();
  });

  it("page-level damage that ordinary queries do NOT notice is still caught", () => {
    const dir = tmp();
    const path = join(dir, "app.db");
    bigDatabase(path);
    damagePages(path);

    // The trap: the damaged file still answers a plain count, so only a real check can tell.
    const probe = openDatabase(join(dir, "probe-copy.db"));
    probe.close();
    expect(checkDatabaseFile(path)).toMatchObject({ ok: false, corrupt: true });

    const damaged = sha(path);
    const result = openDatabaseSafe(path, { quarantineDir: join(dir, "q") });
    expect(result.quarantined).not.toBeNull();
    expect(sha(result.quarantined!.path)).toBe(damaged);
    result.db.close();
  });

  it("a truncated file is quarantined", () => {
    const dir = tmp();
    const path = join(dir, "app.db");
    bigDatabase(path);
    writeFileSync(path, readFileSync(path).subarray(0, 5000));
    const result = openDatabaseSafe(path, { quarantineDir: join(dir, "q") });
    expect(result.quarantined).not.toBeNull();
    result.db.close();
  });

  it("stale -wal/-shm files move with the corrupt database, so they cannot be replayed onto the new one", () => {
    const dir = tmp();
    const path = join(dir, "app.db");
    writeFileSync(path, Buffer.from("garbage ".repeat(500)));
    writeFileSync(`${path}-wal`, Buffer.from("stale wal ".repeat(500)));
    writeFileSync(`${path}-shm`, Buffer.alloc(32768, 1));

    const result = openDatabaseSafe(path, { quarantineDir: join(dir, "q") });
    expect(result.quarantined).not.toBeNull();
    expect(existsSync(`${result.quarantined!.path}-wal`)).toBe(true);
    expect(existsSync(`${result.quarantined!.path}-shm`)).toBe(true);
    expect(result.db.prepare("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
    result.db.close();
  });

  // Regression guard for the healthy case only. It does NOT protect the read-only fix: for a healthy database a
  // read-write check would also replay the WAL, so this passes either way (confirmed by mutation M1). The test that
  // guards the fix is "stale -wal/-shm files move with the corrupt database" above.
  it("after an unclean shutdown, every committed batch (some only in the WAL) is still there and nothing is quarantined", async () => {
    const dir = tmp();
    const path = join(dir, "app.db");
    const writer = fileURLToPath(new URL("./fixtures/crash-writer.ts", import.meta.url));
    const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", writer, path], { stdio: ["ignore", "pipe", "pipe"] });
    let ticks = 0;
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("writer too slow")), 15_000);
      child.stdout.on("data", (d: Buffer) => {
        ticks += String(d).split(/\r?\n/).filter((l) => l === "tick").length;
        if (ticks >= 30) {
          clearTimeout(t);
          resolve();
        }
      });
    });
    const gone = new Promise<void>((resolve) => child.once("exit", () => resolve()));
    child.kill("SIGKILL");
    await gone;
    expect(existsSync(`${path}-wal`)).toBe(true); // the unclean shutdown left a WAL behind

    const result = openDatabaseSafe(path, { quarantineDir: join(dir, "q") });
    expect(result.quarantined).toBeNull();
    const nodes = (result.db.prepare("SELECT count(*) c FROM node").get() as { c: number }).c;
    const batches = (result.db.prepare("SELECT count(*) c FROM event WHERE kind = 'batch'").get() as { c: number }).c;
    expect(batches).toBeGreaterThanOrEqual(ticks); // every batch the writer reported committed is still there
    expect(nodes).toBe(batches * 10);
    result.db.close();
  }, 60_000);

  it("a healthy database is left completely alone", () => {
    const dir = tmp();
    const path = join(dir, "app.db");
    bigDatabase(path);
    const result = openDatabaseSafe(path, { quarantineDir: join(dir, "q") });
    expect(result.quarantined).toBeNull();
    expect(result.suggestedBackup).toBeNull();
    expect(listWorkspaces(createContext(result.db)).map((w) => w.name)).toEqual(["grande"]);
    expect(existsSync(join(dir, "q"))).toBe(false);
    result.db.close();
  });

  it("a database from a NEWER app is refused and NOT moved: it is healthy, just not ours to open", () => {
    const dir = tmp();
    const path = join(dir, "app.db");
    const newer: Migration = { version: MIGRATIONS.at(-1)!.version + 1, name: "future", up: ["CREATE TABLE future(x)"] };
    openDatabase(path, [...MIGRATIONS, newer]).close();
    const before = sha(path);

    expect(() => openDatabaseSafe(path, { quarantineDir: join(dir, "q") })).toThrow(SchemaTooNewError);
    expect(sha(path)).toBe(before);
    expect(existsSync(join(dir, "q"))).toBe(false);
  });

  it("offers the newest VALID backup, never restores it on its own, and skips a damaged one", () => {
    const dir = tmp();
    const path = join(dir, "app.db");
    const backups = join(dir, "backups");
    const live = openDatabase(path);
    createWorkspace(createContext(live), "salvo");
    const base = Date.parse("2026-03-01T00:00:00.000Z");
    const good = createBackup(live, backups, () => new Date(base));
    const newestButBad = createBackup(live, backups, () => new Date(base + 3_600_000));
    live.close();
    const bytes = readFileSync(newestButBad.path);
    flipByte(bytes, bytes.length - 100);
    writeFileSync(newestButBad.path, bytes);

    writeFileSync(path, Buffer.from("broken ".repeat(900)));
    const result = openDatabaseSafe(path, { quarantineDir: join(dir, "q"), backupDir: backups });
    expect(result.suggestedBackup?.path).toBe(good.path);
    expect(listWorkspaces(createContext(result.db))).toEqual([]); // offered, not applied
    expect(statSync(result.suggestedBackup!.path).size).toBeGreaterThan(0);
    result.db.close();
  });

  it("with no usable backup it says so instead of inventing one", () => {
    const dir = tmp();
    const path = join(dir, "app.db");
    writeFileSync(path, Buffer.from("broken ".repeat(900)));
    const result = openDatabaseSafe(path, { quarantineDir: join(dir, "q"), backupDir: join(dir, "nope") });
    expect(result.suggestedBackup).toBeNull();
    result.db.close();
  });
});
