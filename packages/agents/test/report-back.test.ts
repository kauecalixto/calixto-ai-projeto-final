import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { createContext, openDatabase } from "@calixto/core";
import { AgentsClient } from "@calixto/protocol/client";
import { AgentsDaemon } from "../src/index.ts";
import { sleepOnly, sleepThenEmit } from "./shell-cmds.ts";

const execFileAsync = promisify(execFile);
const CLI = resolve(__dirname, "../../../scripts/agent-tools/calixto.mjs");

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

const until = async (check: () => boolean | Promise<boolean>, ms = 40_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("condition not met in time");
};

/** Orquestrador e agente são terminais reais; a conexão vai só do orquestrador para o agente (o agente não poderia perguntar de volta). */
async function setup() {
  const dir = mkdtempSync(join(tmpdir(), "calixto-report-"));
  const db = openDatabase(join(dir, "t.db"));
  const secret = randomBytes(32).toString("hex");
  const daemon = new AgentsDaemon({ ctx: createContext(db), token: secret });
  const pipe = await daemon.listen();
  const ui = await AgentsClient.connect(pipe, secret);
  cleanups.push(async () => {
    ui.close();
    await daemon.close();
    try {
      db.close();
    } catch {
      // ignore
    }
    rmSync(dir, { recursive: true, force: true });
  });
  const ws = await ui.request("workspace.create", { name: "Report" });
  const lead = daemon.pty.create(ws.id, { shell: "powershell" });
  const leadNode = await ui.request("node.add", { workspaceId: ws.id, kind: "agent", x: 0, y: 0, w: 360, h: 240, payload: { name: "Lead", terminalId: lead.id } });
  await ui.request("agent.create", { workspaceId: ws.id, nodeId: leadNode.id, name: "Lead" });
  const worker = daemon.pty.create(ws.id, { shell: "powershell" });
  const workerNode = await ui.request("node.add", { workspaceId: ws.id, kind: "agent", x: 600, y: 0, w: 360, h: 240, payload: { name: "Worker", terminalId: worker.id } });
  await ui.request("agent.create", { workspaceId: ws.id, nodeId: workerNode.id, name: "Worker" });
  await ui.request("connection.create", { workspaceId: ws.id, from: leadNode.id, to: workerNode.id, kind: "comm", directed: true });
  const env = {
    ...process.env,
    CALIXTO_PIPE: pipe,
    CALIXTO_TERMINAL_ID: lead.id,
    CALIXTO_TOKEN: daemon.pty.tokenForTerminal(ws.id, lead.id)!,
    CALIXTO_WORKSPACE_ID: ws.id,
    CALIXTO_REPORT_QUIET_MS: "1500",
  };
  const cli = (...args: string[]) => execFileAsync("node", [CLI, ...args], { env });
  const screen = (id: string) => daemon.pty.screen(ws.id, id).join("\n");
  return { daemon, db, ui, ws, lead, worker, cli, screen };
}

describe("o agente que termina avisa o orquestrador sozinho", () => {
  it("pedido assíncrono: o resultado aparece no terminal do orquestrador e a tarefa fecha", async () => {
    const s = await setup();
    // o "agente" demora e imprime o resultado depois de o orquestrador já ter largado a chamada
    const out = await s.cli("task", "send", "Worker", sleepThenEmit(3, "RESULTADO-ABC", "6*7"), "--async");
    expect(out.stdout).toContain("Tarefa enviada");

    // o aviso é digitado linha a linha: espera o resultado também, não só o começo da frase
    await until(() => s.screen(s.lead.id).includes("terminou a tarefa") && s.screen(s.lead.id).includes("RESULTADO-ABC-42"));
    const lead = s.screen(s.lead.id);
    expect(lead).toContain("RESULTADO-ABC-42");

    const tasks = await s.ui.request("task.list", { workspaceId: s.ws.id });
    expect(tasks.map((t) => t.status)).toEqual(["completed"]);
    await until(() => (s.db.prepare("SELECT kind FROM event WHERE workspace_id = ?").all(s.ws.id) as Array<{ kind: string }>).some((e) => e.kind === "agent.report"), 5000);
  });

  it("dois pedidos seguidos ao mesmo agente geram um aviso só e fecham as duas tarefas", async () => {
    const s = await setup();
    await s.cli("task", "send", "Worker", sleepThenEmit(2, "PRIMEIRO", "1+1"), "--async");
    await s.cli("task", "send", "Worker", "'SEGUNDO-OK'", "--async");
    await until(() => s.screen(s.lead.id).includes("terminou a tarefa"));
    await until(async () => (await s.ui.request("task.list", { workspaceId: s.ws.id })).every((t) => t.status === "completed"));
    const avisos = s.screen(s.lead.id).split("terminou a tarefa").length - 1;
    expect(avisos).toBe(1);
  });

  it("o agente fecha antes de terminar: o orquestrador é avisado da falha, não fica sem notícia", async () => {
    const s = await setup();
    await s.cli("task", "send", "Worker", sleepOnly(30), "--async");
    await new Promise((r) => setTimeout(r, 1500));
    await s.daemon.pty.kill(s.ws.id, s.worker.id);
    await until(() => s.screen(s.lead.id).includes("parou sem concluir"));
    const tasks = await s.ui.request("task.list", { workspaceId: s.ws.id });
    expect(tasks.map((t) => t.status)).toEqual(["failed"]);
  });
});
