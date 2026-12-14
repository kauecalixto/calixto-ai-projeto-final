import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createContext, openDatabase, type Db } from "@calixto/core";
import { AgentsClient } from "@calixto/protocol/client";
import type { WireEvent } from "@calixto/protocol";
import { AgentsDaemon } from "../src/index.ts";

/**
 * A tela anima os fios com o evento `agent.comm`. Estes testes provam que ele só sai quando um pedido entre agentes
 * REALMENTE acontece (daemon, terminais e agentes de verdade) e na ordem real das fases: nada de comunicação inventada.
 */
const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});
const until = async (check: () => boolean | Promise<boolean>, ms = 30_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("condition not met in time");
};

const ECHO = [
  "process.stdin.setEncoding('utf8');",
  "let buf = '';",
  "process.stdin.on('data', (d) => {",
  "  buf += d; let i;",
  "  while ((i = buf.search(/[\\r\\n]/)) >= 0) {",
  "    const line = buf.slice(0, i); buf = buf.slice(i + 1);",
  "    if (line.trim()) console.log('RECEBIDO<<' + line + '>>');",
  "  }",
  "});",
  "console.log('PRONTO');",
].join("\n");
// agente "mudo": terminal em modo cru, sem eco e sem nenhuma saída depois do PRONTO (quem pergunta fica sem resposta)
const MUTE = ["console.log('PRONTO');", "if (process.stdin.setRawMode) process.stdin.setRawMode(true);", "process.stdin.resume();", "process.stdin.on('data', () => {});"].join("\n");

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), "calixto-comm-"));
  const echo = join(dir, "echo.mjs");
  const mute = join(dir, "mute.mjs");
  writeFileSync(echo, ECHO);
  writeFileSync(mute, MUTE);
  const db: Db = openDatabase(join(dir, "t.db"));
  const token = randomBytes(32).toString("hex");
  const daemon = new AgentsDaemon({ ctx: createContext(db), token });
  const pipe = await daemon.listen();
  const ui = await AgentsClient.connect(pipe, token);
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
  const events: Array<Extract<WireEvent, { event: "agent.comm" }>["params"]> = [];
  ui.onEvent((e) => {
    if (e.event === "agent.comm") events.push(e.params);
  });
  const ws = await ui.request("workspace.create", { name: "Comm" });
  const addAgent = async (name: string, script: string | null) => {
    const t = script ? daemon.pty.create(ws.id, { shell: "powershell", command: `node "${script}"` }) : null;
    const node = await ui.request("node.add", { workspaceId: ws.id, kind: "agent", x: 0, y: 0, w: 360, h: 240, payload: { name, ...(t ? { terminalId: t.id } : {}) } });
    await ui.request("agent.create", { workspaceId: ws.id, nodeId: node.id, name });
    if (t) await until(() => daemon.pty.screen(ws.id, t.id).join("\n").includes("PRONTO"));
    return node;
  };
  const connect = (from: string, to: string) => ui.request("connection.create", { workspaceId: ws.id, from, to, kind: "comm", directed: true });
  return { ui, ws, events, echo, mute, addAgent, connect };
}

describe("evento agent.comm: o que a tela anima nos fios", () => {
  it("pedido entre dois agentes: sending, processing e done, nessa ordem, com origem e destino reais", async () => {
    const s = await setup();
    const a = await s.addAgent("Lider", s.echo);
    const b = await s.addAgent("Worker", s.echo);
    await s.connect(a.id, b.id);
    const r = await s.ui.request("agent.ask", { workspaceId: s.ws.id, target: "Worker", fromNodeId: a.id, prompt: "oi worker", timeoutMs: 15_000 });
    expect(r.status).toBe("completed");
    await until(() => s.events.some((e) => e.phase === "done"));
    expect(s.events.map((e) => e.phase)).toEqual(["sending", "processing", "done"]);
    expect(new Set(s.events.map((e) => e.commId)).size).toBe(1);
    expect(s.events.every((e) => e.fromNodeId === a.id && e.toNodeId === b.id && e.workspaceId === s.ws.id)).toBe(true);
  }, 90_000);

  it("pedido do usuário (chat): sem origem (fromNodeId nulo), só o destino", async () => {
    const s = await setup();
    const b = await s.addAgent("Worker", s.echo);
    await s.ui.request("agent.ask", { workspaceId: s.ws.id, target: "Worker", prompt: "oi", timeoutMs: 15_000 });
    await until(() => s.events.some((e) => e.phase === "done"));
    expect(s.events.every((e) => e.fromNodeId === null && e.toNodeId === b.id)).toBe(true);
  }, 90_000);

  it("duas conversas ao mesmo tempo têm commId diferentes e não se misturam", async () => {
    const s = await setup();
    const a = await s.addAgent("Lider", s.echo);
    const b = await s.addAgent("W1", s.echo);
    const c = await s.addAgent("W2", s.echo);
    await s.connect(a.id, b.id);
    await s.connect(a.id, c.id);
    await Promise.all([
      s.ui.request("agent.ask", { workspaceId: s.ws.id, target: "W1", fromNodeId: a.id, prompt: "um", timeoutMs: 20_000 }),
      s.ui.request("agent.ask", { workspaceId: s.ws.id, target: "W2", fromNodeId: a.id, prompt: "dois", timeoutMs: 20_000 }),
    ]);
    await until(() => s.events.filter((e) => e.phase === "done").length === 2);
    const ids = new Set(s.events.map((e) => e.commId));
    expect(ids.size).toBe(2);
    for (const id of ids) {
      const mine = s.events.filter((e) => e.commId === id);
      expect(new Set(mine.map((e) => e.toNodeId)).size).toBe(1); // cada conversa fala com UM destino
      expect(mine.map((e) => e.phase)).toEqual(["sending", "processing", "done"]);
    }
  }, 120_000);

  it("agente sem terminal: só 'failed' (nada foi entregue, então não há 'sending' nem 'processing')", async () => {
    const s = await setup();
    await s.addAgent("Fantasma", null);
    const r = await s.ui.request("agent.ask", { workspaceId: s.ws.id, target: "Fantasma", prompt: "alguem ai?", timeoutMs: 5_000 });
    expect(r.status).toBe("failed");
    expect(s.events.map((e) => e.phase)).toEqual(["failed"]);
  }, 60_000);

  it("sem conexão 'comm' o pedido é recusado e NENHUM evento sai", async () => {
    const s = await setup();
    const a = await s.addAgent("Lider", s.echo);
    await s.addAgent("Worker", s.echo);
    await expect(s.ui.request("agent.ask", { workspaceId: s.ws.id, target: "Worker", fromNodeId: a.id, prompt: "oi", timeoutMs: 5_000 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await new Promise((r) => setTimeout(r, 400));
    expect(s.events).toEqual([]);
  }, 60_000);

  it("agente que não responde: sending, processing e pending (nunca 'done')", async () => {
    const s = await setup();
    await s.addAgent("Mudo", s.mute);
    const r = await s.ui.request("agent.ask", { workspaceId: s.ws.id, target: "Mudo", prompt: "voce esta ai?", timeoutMs: 4_000 });
    expect(r.status).toBe("pending");
    await until(() => s.events.some((e) => e.phase === "pending"));
    expect(s.events.map((e) => e.phase)).toEqual(["sending", "processing", "pending"]);
  }, 60_000);
});
