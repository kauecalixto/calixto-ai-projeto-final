import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  addNode, connect, createBackup, createContext, createWorkspace, duplicateWorkspace, listBackups,
  listWorkspaces, openDatabase, pruneBackups, restoreBackup, setCamera, setSecret, startBackupSchedule,
  verifyBackup, type Context,
} from "../src/index.ts";
import { MarkerEncryptor, TestEncryptor, filesContaining, flipByte, makeTempDir, removeDir } from "./helpers.ts";

const dirs: string[] = [];
const tmp = () => {
  const d = makeTempDir("calixto-backup-");
  dirs.push(d);
  return d;
};
afterEach(() => {
  while (dirs.length) removeDir(dirs.pop()!);
});

/** Everything that is not a secret, in a stable order, so two databases can be compared logically. */
function logicalSnapshot(ctx: Context): string {
  const rows = (sql: string) => ctx.db.prepare(sql).all();
  return JSON.stringify({
    workspaces: rows("SELECT * FROM workspace ORDER BY id"),
    nodes: rows("SELECT * FROM node ORDER BY id"),
    connections: rows("SELECT * FROM connection ORDER BY id"),
    events: rows("SELECT id, workspace_id, kind, actor, payload_json FROM event WHERE kind NOT LIKE 'secret.%' ORDER BY id"),
  });
}

function populate(ctx: Context): void {
  for (let i = 0; i < 6; i++) {
    const ws = createWorkspace(ctx, `Projeto ${i}`);
    const a = addNode(ctx, ws.id, { kind: "agent", x: i, y: 1, w: 100, h: 50, payload: { role: "dev", i } });
    const b = addNode(ctx, ws.id, { kind: "note", x: 5, y: 5, w: 10, h: 10 });
    connect(ctx, ws.id, { from: a.id, to: b.id, kind: "comm" });
    setCamera(ctx, ws.id, { x: i, y: -i, zoom: 1.5 });
  }
  duplicateWorkspace(ctx, listWorkspaces(ctx)[0]!.id);
}

describe("AC-008.3 backup and restore", () => {
  it("backup then restore on a clean path reproduces every non-secret byte of logical state", () => {
    const dir = tmp();
    const live = openDatabase(join(dir, "live.db"));
    const ctx = createContext(live);
    populate(ctx);
    const before = logicalSnapshot(ctx);
    const backup = createBackup(live, join(dir, "backups"));
    expect(verifyBackup(backup.path)).toEqual({ ok: true });
    live.close();

    restoreBackup({ backupPath: backup.path, targetPath: join(dir, "fresh", "restored.db"), quarantineDir: join(dir, "q") });
    const restored = openDatabase(join(dir, "fresh", "restored.db"));
    const after = logicalSnapshot(createContext(restored));
    restored.close();
    expect(after).toBe(before);
    expect(JSON.parse(before).nodes.length).toBeGreaterThan(10); // the comparison is not vacuous
  });

  it("secrets are never in a backup, and the restored database has none", () => {
    const dir = tmp();
    const live = openDatabase(join(dir, "live.db"));
    const ctx = createContext(live);
    // MarkerEncryptor makes the stored ciphertext recognisable, so we can prove it is gone from the backup file.
    setSecret(ctx, new MarkerEncryptor(), "anthropic", "SENTINEL-in-backup-test-aaaaaaaaaaaaaaaa");
    createWorkspace(ctx, "x");
    expect(filesContaining(dir, MarkerEncryptor.MARKER).length).toBeGreaterThan(0); // present in the live db: the check is meaningful
    const backup = createBackup(live, join(dir, "backups"));
    expect(backup.manifest.excludedTables).toContain("secret");
    live.close();
    restoreBackup({ backupPath: backup.path, targetPath: join(dir, "r.db"), quarantineDir: join(dir, "q") });
    const restored = openDatabase(join(dir, "r.db"));
    expect(restored.prepare("SELECT count(*) c FROM secret").get()).toEqual({ c: 0 });
    restored.close();
    // Not even the ciphertext is left in the backup file: no freed page keeps it. (The secret's NAME is still in the
    // event log by design; names are not secret, values are.)
    expect(readFileSync(backup.path).includes(Buffer.from(MarkerEncryptor.MARKER))).toBe(false);
  });

  it("a snapshot taken while another process is writing is always consistent (no torn batch)", async () => {
    const dir = tmp();
    const dbPath = join(dir, "busy.db");
    const writer = fileURLToPath(new URL("./fixtures/crash-writer.ts", import.meta.url));
    const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", writer, dbPath], { stdio: ["ignore", "pipe", "pipe"] });
    try {
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(() => reject(new Error("writer did not start")), 15_000);
        child.stdout.on("data", () => {
          clearTimeout(t);
          resolve();
        });
        child.on("error", reject);
      });
      const live = openDatabase(dbPath);
      const seen: number[] = [];
      for (let i = 0; i < 12; i++) {
        const b = createBackup(live, join(dir, "backups"));
        expect(verifyBackup(b.path)).toEqual({ ok: true });
        const copy = openDatabase(b.path);
        const nodes = (copy.prepare("SELECT count(*) c FROM node").get() as { c: number }).c;
        const batches = (copy.prepare("SELECT count(*) c FROM event WHERE kind = 'batch'").get() as { c: number }).c;
        copy.close();
        expect(nodes).toBe(batches * 10); // each batch is 10 nodes + 1 event, atomically
        seen.push(batches);
      }
      live.close();
      expect(seen[seen.length - 1]).toBeGreaterThan(seen[0]!); // the writer really was running meanwhile
    } finally {
      const gone = new Promise<void>((resolve) => child.once("exit", () => resolve()));
      child.kill("SIGKILL");
      await gone;
    }
  }, 60_000);

  it("a damaged backup is detected and refused; the target is left alone", () => {
    const dir = tmp();
    const live = openDatabase(join(dir, "live.db"));
    populate(createContext(live));
    const backup = createBackup(live, join(dir, "backups"));
    live.close();

    const bytes = readFileSync(backup.path);
    flipByte(bytes, Math.floor(bytes.length / 2));
    writeFileSync(backup.path, bytes);
    expect(verifyBackup(backup.path)).toMatchObject({ ok: false, reason: expect.stringContaining("checksum") });

    writeFileSync(join(dir, "target.db"), "precious");
    expect(() => restoreBackup({ backupPath: backup.path, targetPath: join(dir, "target.db"), quarantineDir: join(dir, "q") })).toThrow(/refusing to restore/);
    expect(readFileSync(join(dir, "target.db"), "utf8")).toBe("precious");
  });

  it("missing manifest, or a manifest from a newer app, is refused", () => {
    const dir = tmp();
    const live = openDatabase(join(dir, "live.db"));
    createWorkspace(createContext(live), "x");
    const backup = createBackup(live, join(dir, "backups"));
    live.close();

    const manifestFile = `${backup.path}.json`;
    const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
    writeFileSync(manifestFile, JSON.stringify({ ...manifest, schemaVersion: 99 }));
    expect(verifyBackup(backup.path)).toMatchObject({ ok: false, reason: expect.stringContaining("newer") });
    writeFileSync(manifestFile, "{ not json");
    expect(verifyBackup(backup.path)).toMatchObject({ ok: false, reason: expect.stringContaining("manifest") });
  });

  it("restoring over an existing database moves it to quarantine instead of deleting it", () => {
    const dir = tmp();
    const target = join(dir, "app.db");
    const old = openDatabase(target);
    createWorkspace(createContext(old), "ANTIGO");
    old.close();

    const src = openDatabase(join(dir, "src.db"));
    createWorkspace(createContext(src), "NOVO");
    const backup = createBackup(src, join(dir, "backups"));
    src.close();

    const { replaced } = restoreBackup({ backupPath: backup.path, targetPath: target, quarantineDir: join(dir, "q") });
    expect(replaced && existsSync(replaced)).toBe(true);
    const now = openDatabase(target);
    expect(listWorkspaces(createContext(now)).map((w) => w.name)).toEqual(["NOVO"]);
    now.close();
    const kept = openDatabase(replaced!);
    expect(listWorkspaces(createContext(kept)).map((w) => w.name)).toEqual(["ANTIGO"]);
    kept.close();
  });

  it("retention keeps the newest N and always at least one", () => {
    const dir = tmp();
    const live = openDatabase(join(dir, "live.db"));
    createWorkspace(createContext(live), "x");
    const backups = join(dir, "backups");
    const base = Date.parse("2026-01-01T00:00:00.000Z");
    const made = [0, 1, 2, 3, 4].map((i) => createBackup(live, backups, () => new Date(base + i * 3_600_000)));
    expect(listBackups(backups)).toHaveLength(5);
    expect(pruneBackups(backups, 2)).toHaveLength(3);
    expect(listBackups(backups).map((b) => b.path)).toEqual([made[4]!.path, made[3]!.path]);
    expect(pruneBackups(backups, 0)).toHaveLength(1); // keep=0 still leaves the newest
    expect(listBackups(backups)).toHaveLength(1);
    expect(existsSync(`${made[0]!.path}.json`)).toBe(false); // manifests go with their backups
    live.close();
  });

  it("the schedule produces backups repeatedly and stops when told", async () => {
    const dir = tmp();
    const live = openDatabase(join(dir, "live.db"));
    createWorkspace(createContext(live), "x");
    const errors: unknown[] = [];
    const stop = startBackupSchedule({ db: live, dir: join(dir, "backups"), intervalMs: 60, keep: 100, onError: (e) => errors.push(e) });
    // Wait for the CONDITION, not for a fixed time: under CPU load (parallel suites) a timer fires late and a fixed
    // window yields fewer backups than expected. The deadline is only a safety net.
    const deadline = Date.now() + 20_000;
    while (listBackups(join(dir, "backups")).length < 3 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
    stop();
    await new Promise((r) => setTimeout(r, 300)); // let a backup that was already running finish
    const count = listBackups(join(dir, "backups")).length;
    expect(count).toBeGreaterThanOrEqual(3);
    await new Promise((r) => setTimeout(r, 400)); // several intervals: nothing new may appear after stop()
    expect(listBackups(join(dir, "backups")).length).toBe(count);
    expect(errors).toEqual([]);
    live.close();
  });

  it("the whole output tree stays free of a planted secret (backups included)", () => {
    const dir = tmp();
    const live = openDatabase(join(dir, "live.db"));
    setSecret(createContext(live), new TestEncryptor(), "k", "SENTINEL-tree-scan-0123456789abcdefghij");
    createBackup(live, join(dir, "backups"));
    expect(filesContaining(dir, "SENTINEL-tree-scan-0123456789abcdefghij")).toEqual([]);
    live.close();
  });
});
