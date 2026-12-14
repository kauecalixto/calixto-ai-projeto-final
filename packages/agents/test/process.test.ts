import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { AgentsClient } from "@calixto/protocol/client";

const main = fileURLToPath(new URL("../src/main.ts", import.meta.url));
const children: ChildProcessWithoutNullStreams[] = [];
const dirs: string[] = [];
afterEach(async () => {
  // On Windows a killed process releases its file handles a moment later, so wait for exit
  // and retry the delete instead of racing it.
  const running = children.splice(0);
  for (const child of running) {
    if (isRunning(child)) {
      const gone = new Promise<void>((resolve) => child.once("exit", () => resolve()));
      child.kill("SIGKILL");
      await gone;
    }
  }
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

function firstLine(child: ChildProcessWithoutNullStreams, timeoutMs = 15000): Promise<string> {
  return new Promise((resolve, reject) => {
    let buf = "";
    const timer = setTimeout(() => reject(new Error(`no output from agents: ${buf}`)), timeoutMs);
    child.stdout.on("data", (d: Buffer) => {
      buf += d.toString("utf8");
      const i = buf.indexOf("\n");
      if (i >= 0) {
        clearTimeout(timer);
        resolve(buf.slice(0, i));
      }
    });
  });
}

interface Started {
  pipe: string;
  quarantined: { path: string; reason: string } | null;
  suggestedBackup: string | null;
}

async function launch(dbPath: string, token: string, extraEnv: Record<string, string> = {}) {
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", main], {
    env: { ...process.env, CALIXTO_DB: dbPath, ...extraEnv },
    stdio: ["pipe", "pipe", "pipe"],
  });
  children.push(child);
  child.stdin.write(`${token}\n`);
  const started = JSON.parse(await firstLine(child)) as Started;
  return { child, ...started };
}

// A process killed by a signal has exitCode === null and signalCode set, so check both.
function isRunning(child: ChildProcessWithoutNullStreams): boolean {
  return child.exitCode === null && child.signalCode === null;
}

const exited = (child: ChildProcessWithoutNullStreams) =>
  new Promise<number | null>((resolve) => (isRunning(child) ? child.once("exit", (code) => resolve(code)) : resolve(child.exitCode)));

describe("agents as a separate process", () => {
  it("the token never appears in the command line; data survives a daemon restart; stdin close stops it cleanly", async () => {
    const dir = mkdtempSync(join(tmpdir(), "calixto-proc-"));
    dirs.push(dir);
    const dbPath = join(dir, "p.db");
    const token = randomBytes(32).toString("hex");

    const first = await launch(dbPath, token);

    if (process.platform === "win32") {
      const cmdline = execFileSync(
        "powershell.exe",
        ["-NoProfile", "-Command", `(Get-CimInstance Win32_Process -Filter "ProcessId=${first.child.pid}").CommandLine`],
        { encoding: "utf8" },
      );
      expect(cmdline).toContain("main.ts");
      expect(cmdline).not.toContain(token);
    }

    const client = await AgentsClient.connect(first.pipe, token, { timeoutMs: 5000 });
    const ws = await client.request("workspace.create", { name: "persistente" });
    client.close();

    first.child.stdin.end(); // portable "stop" signal
    expect(await exited(first.child)).toBe(0);

    const second = await launch(dbPath, token);
    const again = await AgentsClient.connect(second.pipe, token, { timeoutMs: 5000 });
    expect((await again.request("workspace.get", { workspaceId: ws.id })).name).toBe("persistente");
    again.close();
  }, 60_000);

  it("killing the daemon hard (SIGKILL) loses no committed data", async () => {
    const dir = mkdtempSync(join(tmpdir(), "calixto-proc-"));
    dirs.push(dir);
    const dbPath = join(dir, "k.db");
    const token = randomBytes(32).toString("hex");

    const first = await launch(dbPath, token);
    const client = await AgentsClient.connect(first.pipe, token, { timeoutMs: 5000 });
    const ids: string[] = [];
    for (let i = 0; i < 25; i++) ids.push((await client.request("workspace.create", { name: `W${i}` })).id);
    first.child.kill("SIGKILL");
    await exited(first.child);

    const second = await launch(dbPath, token);
    const again = await AgentsClient.connect(second.pipe, token, { timeoutMs: 5000 });
    const listed = (await again.request("workspace.list", {})).map((w) => w.id);
    expect(listed.sort()).toEqual([...ids].sort());
    again.close();
  }, 60_000);

  it("takes periodic backups on its own, and each one verifies", async () => {
    const dir = mkdtempSync(join(tmpdir(), "calixto-proc-"));
    dirs.push(dir);
    const token = randomBytes(32).toString("hex");
    const { child, pipe } = await launch(join(dir, "b.db"), token, { CALIXTO_BACKUP_INTERVAL_MS: "150" });
    const client = await AgentsClient.connect(pipe, token, { timeoutMs: 5000 });
    await client.request("workspace.create", { name: "no backup" });
    await new Promise((r) => setTimeout(r, 900));
    client.close();
    child.stdin.end();
    await exited(child);

    const { listBackups, verifyBackup } = await import("@calixto/core");
    const found = listBackups(join(dir, "backups"));
    expect(found.length).toBeGreaterThanOrEqual(2);
    expect(found.every((b) => verifyBackup(b.path).ok)).toBe(true);
  }, 60_000);

  it("a damaged database is quarantined at startup, a fresh one serves, and the valid backup is suggested but not applied", async () => {
    const dir = mkdtempSync(join(tmpdir(), "calixto-proc-"));
    dirs.push(dir);
    const dbPath = join(dir, "d.db");
    const token = randomBytes(32).toString("hex");

    // First life: create data and let the daemon write a backup of it.
    const first = await launch(dbPath, token, { CALIXTO_BACKUP_INTERVAL_MS: "150" });
    const c1 = await AgentsClient.connect(first.pipe, token, { timeoutMs: 5000 });
    await c1.request("workspace.create", { name: "importante" });
    await new Promise((r) => setTimeout(r, 700));
    c1.close();
    first.child.stdin.end();
    await exited(first.child);
    expect(readdirSync(join(dir, "backups")).some((n) => n.endsWith(".db"))).toBe(true);

    // The database file is destroyed.
    writeFileSync(dbPath, Buffer.from("not a database any more ".repeat(400)));

    const second = await launch(dbPath, token);
    expect(second.quarantined).not.toBeNull();
    expect(existsSync(second.quarantined!.path)).toBe(true);
    expect(second.suggestedBackup).toMatch(/backup-.*\.db$/);
    const c2 = await AgentsClient.connect(second.pipe, token, { timeoutMs: 5000 });
    expect(await c2.request("workspace.list", {})).toEqual([]); // fresh database: nothing auto-restored
    c2.close();
  }, 60_000);

  it("terminals are managed over the wire by the real daemon process and killed on exit", async () => {
    const dir = mkdtempSync(join(tmpdir(), "calixto-proc-term-"));
    dirs.push(dir);
    const dbPath = join(dir, "term.db");
    const token = randomBytes(32).toString("hex");

    const { child, pipe } = await launch(dbPath, token);
    const client = await AgentsClient.connect(pipe, token, { timeoutMs: 5000 });
    const ws = await client.request("workspace.create", { name: "ws" });
    const t = await client.request("terminal.create", { workspaceId: ws.id });

    const alive = (pid: number) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    expect(alive(t.pid)).toBe(true);

    client.close();
    child.stdin.end();
    await exited(child);

    const start = Date.now();
    while (Date.now() - start < 5000) {
      if (!alive(t.pid)) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(alive(t.pid)).toBe(false);
  }, 60_000);
});
