import { afterEach, describe, expect, it } from "vitest";
import { openDatabase, createContext, type Db } from "@calixto/core";
import { AgentsClient } from "@calixto/protocol/client";
import { AgentsDaemon } from "../src/index.ts";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomBytes } from "node:crypto";

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function start() {
  const dir = mkdtempSync(join(tmpdir(), "calixto-feat-test-"));
  const dbPath = join(dir, "t.db");
  const db = openDatabase(dbPath);
  const secret = randomBytes(32).toString("hex");
  const daemon = new AgentsDaemon({ ctx: createContext(db), token: secret });
  const pipe = await daemon.listen();
  cleanups.push(async () => {
    await daemon.close();
    try {
      db.close();
    } catch {
      // ignore
    }
    rmSync(dir, { recursive: true, force: true });
  });
  return { daemon, pipe, token: secret, dbPath, db };
}

describe("Parte J — File Explorer & Git Integration (Requirements 31, 32)", () => {

  it("System Diagnostics & Redacted Logging", async () => {
    const s = await start();
    const c = await AgentsClient.connect(s.pipe, s.token);
    cleanups.push(() => c.close());

    const ws = await c.request("workspace.create", { name: "Diag WS" });
    const diag = await c.request("system.diagnostics", { workspaceId: ws.id });
    expect(diag.platform).toBeDefined();
    expect(diag.nodeVersion).toBeDefined();
    expect(diag.activeTerminals).toBeGreaterThanOrEqual(0);
  });

  it("Task Context & History: complete lifecycle (Item 30)", async () => {
    const s = await start();
    const c = await AgentsClient.connect(s.pipe, s.token);
    cleanups.push(() => c.close());

    const ws = await c.request("workspace.create", { name: "Task Context WS" });

    // 1. Create rich task with context
    const task = await c.request("task.create", {
      workspaceId: ws.id,
      title: "Implement Feature Z",
      description: "Full task specification",
      instructions: "Follow coding standards",
      stage: "intake",
    });
    expect(task.title).toBe("Implement Feature Z");
    expect(task.description).toBe("Full task specification");

    // 2. Update task through workflow
    const updated = await c.request("task.update", {
      workspaceId: ws.id,
      taskId: task.id,
      stage: "implementation",
      status: "in_progress",
      results: { commitHash: "abc1234" },
    });
    expect(updated.stage).toBe("implementation");
    expect(updated.status).toBe("in_progress");
    expect((updated.results as any).commitHash).toBe("abc1234");

    // 3. Get task
    const fetched = await c.request("task.get", { workspaceId: ws.id, taskId: task.id });
    expect(fetched.id).toBe(task.id);
    expect((fetched.results as any).commitHash).toBe("abc1234");
  });
});

describe("Projeto com pasta (workspace.create { directory })", () => {
  it("guarda a pasta em settings e recusa pasta inexistente ou arquivo", async () => {
    const s = await start();
    const c = await AgentsClient.connect(s.pipe, s.token);
    cleanups.push(() => c.close());
    const folder = mkdtempSync(join(tmpdir(), "calixto-proj-"));
    cleanups.push(() => rmSync(folder, { recursive: true, force: true }));

    const ws = await c.request("workspace.create", { name: "Com pasta", directory: folder });
    expect((ws.settings as { directory?: string }).directory).toBe(folder);
    const listed = await c.request("workspace.list", {});
    expect((listed.find((w: { id: string }) => w.id === ws.id)!.settings as { directory?: string }).directory).toBe(folder);

    await expect(c.request("workspace.create", { name: "Fantasma", directory: join(folder, "nao-existe") })).rejects.toThrow();
    writeFileSync(join(folder, "arquivo.txt"), "x");
    await expect(c.request("workspace.create", { name: "Arquivo", directory: join(folder, "arquivo.txt") })).rejects.toThrow();
    // nada foi criado pelas tentativas recusadas
    expect((await c.request("workspace.list", {})).map((w: { name: string }) => w.name)).toEqual(["Com pasta"]);
  });
});

describe("Terminal em WSL (shell: wsl + distro)", () => {
  // O WSL só existe em Windows com uma distribuição instalada: sem ela o teste é pulado, nunca simulado.
  async function firstDistro(c: AgentsClient): Promise<string | null> {
    const r = await c.request("runtime.detect", { runtime: "wsl" });
    const list = ((r.details as { distros?: string[] } | undefined)?.distros ?? []).filter((n) => !/^docker-desktop/i.test(n));
    return r.available && list.length > 0 ? list[0]! : null;
  }

  it("abre um shell Linux de verdade na distribuição pedida e recusa nome de distribuição malicioso", { timeout: 90_000 }, async () => {
    const s = await start();
    const c = await AgentsClient.connect(s.pipe, s.token);
    cleanups.push(() => c.close());
    const ws = await c.request("workspace.create", { name: "WSL WS" });

    // nome com espaço/`;` nunca chega ao wsl.exe (o contrato recusa)
    await expect(c.request("terminal.create", { workspaceId: ws.id, shell: "wsl", distro: "Ubuntu; calc" })).rejects.toThrow();
    await expect(c.request("terminal.create", { workspaceId: ws.id, shell: "wsl", distro: "-e" })).rejects.toThrow();

    const distro = await firstDistro(c);
    if (!distro) {
      console.log("WSL indisponível nesta máquina: parte real do teste pulada");
      return;
    }
    const term = await c.request("terminal.create", { workspaceId: ws.id, shell: "wsl", distro, command: "echo OC-$((40+2)); uname -s" });
    expect(term.shell).toBe("wsl");
    const deadline = Date.now() + 60_000;
    let out = "";
    while (Date.now() < deadline) {
      out = (await c.request("terminal.scrollback", { workspaceId: ws.id, terminalId: term.id })).data;
      if (/OC-42/.test(out.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "")) && out.includes("Linux")) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    const clean = out.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
    expect(clean).toContain("OC-42"); // $((40+2)) calculado pelo bash do Linux, não pelo Windows
    expect(clean).toContain("Linux");
    await c.request("terminal.kill", { workspaceId: ws.id, terminalId: term.id });
  });
});
