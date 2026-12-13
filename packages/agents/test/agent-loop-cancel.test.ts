import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createContext, openDatabase } from "@calixto/core";
import { AgentsClient } from "@calixto/protocol/client";
import { AgentsDaemon } from "../src/index.ts";
import { RotatingModelClient, runAgentLoop } from "../src/loop/index.ts";
import { call, cleanWorkspaces, makeWorkspace, say, scripted, use } from "./loop-helpers.ts";

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  delete process.env["CALIXTO_LOOP_DEADLINE_MS"];
  while (cleanups.length) await cleanups.pop()!();
  cleanWorkspaces();
  delete process.env["CALIXTO_NVIDIA_BASE_URL"];
  delete process.env["NVIDIA_API_KEY"];
});

const never = (signal?: AbortSignal) =>
  new Promise<never>((_, reject) => signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true }));

describe("cancelamento no loop", () => {
  it("cancelar durante a chamada ao modelo termina como 'cancelled', sem virar erro do modelo", async () => {
    const control = new AbortController();
    const model = scripted("m", (req) => never(req.signal));
    const run = runAgentLoop({ model, tools: [], prompt: "oi", signal: control.signal });
    setTimeout(() => control.abort(), 30);
    const r = await run;
    expect(r.status).toBe("cancelled");
    expect(model.requests).toHaveLength(1);
  });

  it("cancelar entre as ferramentas de um turno para antes da próxima ferramenta e do próximo turno", async () => {
    const root = makeWorkspace({ "a.txt": "A", "b.txt": "B" });
    const control = new AbortController();
    const { createWorkspaceTools } = await import("../src/loop/index.ts");
    const tools = createWorkspaceTools(root).map((t) => (t.spec.name === "read_file" ? { ...t, run: async (a: any) => (control.abort(), t.run(a)) } : t));
    const model = scripted("m", () => use(call("1", "read_file", { path: "a.txt" }), call("2", "read_file", { path: "b.txt" })));
    const r = await runAgentLoop({ model, tools, prompt: "leia", signal: control.signal });
    expect(r.status).toBe("cancelled");
    expect(r.toolLog).toHaveLength(1); // a segunda leitura nem começou
    expect(model.requests).toHaveLength(1); // e não houve novo turno
  });

  it("já cancelado antes de começar: nenhuma chamada ao modelo", async () => {
    const model = scripted("m", () => say("oi"));
    const r = await runAgentLoop({ model, tools: [], prompt: "oi", signal: AbortSignal.abort() });
    expect(r.status).toBe("cancelled");
    expect(model.requests).toHaveLength(0);
  });

  it("o rodízio NÃO passa para o próximo modelo quando o motivo foi o cancelamento", async () => {
    const control = new AbortController();
    // ao abortar, o fetch pode falhar com "fetch failed" (conexão cortada): um erro que o rodízio trataria como falha do modelo
    const first = scripted("a", (req) => new Promise<never>((_, reject) => req.signal?.addEventListener("abort", () => reject(new Error("fetch failed")), { once: true })));
    const second = scripted("b", () => say("não devia chegar aqui"));
    const model = new RotatingModelClient([{ client: first }, { client: second }]);
    const run = runAgentLoop({ model, tools: [], prompt: "oi", signal: control.signal });
    setTimeout(() => control.abort(), 30);
    expect((await run).status).toBe("cancelled");
    expect(second.requests).toHaveLength(0);
    // e o modelo cancelado não fica "de molho": a próxima pergunta volta a usá-lo (o cancelamento não é falha dele)
    const next = await runAgentLoop({ model, tools: [], prompt: "de novo", signal: AbortSignal.timeout(80) });
    expect(next.status).toBe("cancelled");
    expect(first.requests).toHaveLength(2);
    expect(second.requests).toHaveLength(0);
  });
});

describe("agent.cancel pelo daemon", () => {
  async function setup(delayMs: number) {
    const hits = { n: 0 };
    const server = createServer((req, res) => {
      req.resume();
      req.on("end", () => {
        hits.n++;
        const tool = { choices: [{ message: { content: null, tool_calls: [{ id: "c", type: "function", function: { name: "list_files", arguments: "{}" } }] } }] };
        setTimeout(() => {
          if (res.destroyed) return;
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify(tool)); // o modelo "nunca para": sempre pede outra ferramenta
        }, delayMs);
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
    cleanups.push(() => new Promise<void>((r) => (server.closeAllConnections(), server.close(() => r()))));
    process.env["CALIXTO_NVIDIA_BASE_URL"] = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
    process.env["NVIDIA_API_KEY"] = "chave-falsa";
    const root = mkdtempSync(join(tmpdir(), "calixto-cancel-"));
    mkdirSync(join(root, "d"));
    writeFileSync(join(root, "d", "a.txt"), "x");
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const db = openDatabase(join(mkdtempSync(join(tmpdir(), "calixto-cancel-db-")), "t.db"));
    const token = randomBytes(32).toString("hex");
    const daemon = new AgentsDaemon({ ctx: createContext(db), token });
    const pipe = await daemon.listen();
    const client = await AgentsClient.connect(pipe, token, { timeoutMs: 5000 });
    let closed = false;
    const closeDaemon = async () => {
      if (closed) return;
      closed = true;
      client.close();
      await daemon.close();
    };
    cleanups.push(async () => {
      await closeDaemon();
      db.close();
    });
    const ws = await client.request("workspace.create", { name: "p", directory: root });
    return { client, ws, hits, daemon, pipe, closeDaemon };
  }
  const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it("cancela uma execução em andamento: volta 'cancelled', para de chamar o modelo e libera o runId", async () => {
    const { client, ws, hits } = await setup(150);
    const run = client.request("agent.loop", { workspaceId: ws.id, prompt: "x", providers: ["nvidia"], runId: "run-1", maxTurns: 20 });
    await settle(400);
    expect(hits.n).toBeGreaterThan(0);
    await expect(client.request("agent.cancel", { workspaceId: ws.id, runId: "run-1" })).resolves.toEqual({ cancelled: true });
    const r = await run;
    expect(r.status).toBe("cancelled");
    const after = hits.n;
    await settle(500);
    expect(hits.n).toBe(after); // nada continua rodando
    await expect(client.request("agent.cancel", { workspaceId: ws.id, runId: "run-1" })).resolves.toEqual({ cancelled: false });
    // o runId pode ser reutilizado
    const again = client.request("agent.loop", { workspaceId: ws.id, prompt: "x", providers: ["nvidia"], runId: "run-1", maxTurns: 2 });
    await expect(again).resolves.toMatchObject({ status: "max_turns" });
  });

  it("cancelar um runId desconhecido, ou de outro workspace, não cancela nada", async () => {
    const { client, ws } = await setup(150);
    const other = await client.request("workspace.create", { name: "outro" });
    const run = client.request("agent.loop", { workspaceId: ws.id, prompt: "x", providers: ["nvidia"], runId: "run-2", maxTurns: 3 });
    await settle(100);
    await expect(client.request("agent.cancel", { workspaceId: other.id, runId: "run-2" })).resolves.toEqual({ cancelled: false });
    await expect(client.request("agent.cancel", { workspaceId: ws.id, runId: "nao-existe" })).resolves.toEqual({ cancelled: false });
    await expect(run).resolves.toMatchObject({ status: "max_turns" });
  });

  it("dois runId iguais ao mesmo tempo: o segundo é recusado e o primeiro segue", async () => {
    const { client, ws } = await setup(150);
    const first = client.request("agent.loop", { workspaceId: ws.id, prompt: "x", providers: ["nvidia"], runId: "dup", maxTurns: 3 });
    await settle(100);
    await expect(client.request("agent.loop", { workspaceId: ws.id, prompt: "y", providers: ["nvidia"], runId: "dup" })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(first).resolves.toMatchObject({ status: "max_turns" });
  });

  it("um terminal de agente (token de terminal) não pode iniciar nem cancelar o agent.loop: só o app", async () => {
    const { client, ws, daemon, pipe } = await setup(10);
    const term = await client.request("terminal.create", { workspaceId: ws.id, shell: "cmd" });
    cleanups.push(() => client.request("terminal.kill", { workspaceId: ws.id, terminalId: term.id }).then(() => undefined, () => undefined));
    const agent = await AgentsClient.connect(pipe, daemon.pty.tokenForTerminal(ws.id, term.id)!);
    cleanups.push(() => agent.close());
    await expect(agent.request("agent.loop", { workspaceId: ws.id, prompt: "x", providers: ["nvidia"] })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(agent.request("agent.cancel", { workspaceId: ws.id, runId: "qualquer" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("runId inválido é recusado pelo contrato", async () => {
    const { client, ws } = await setup(10);
    for (const runId of ["", "a b", "../x", "x".repeat(65)]) {
      await expect(client.request("agent.cancel", { workspaceId: ws.id, runId })).rejects.toMatchObject({ code: "INVALID_PARAMS" });
    }
  });

  it("prazo total: sem ninguém cancelar, uma execução que não termina é cortada sozinha", async () => {
    process.env["CALIXTO_LOOP_DEADLINE_MS"] = "900";
    const { client, ws, hits } = await setup(150);
    const started = Date.now();
    const r = await client.request("agent.loop", { workspaceId: ws.id, prompt: "x", providers: ["nvidia"], maxTurns: 20 });
    expect(r.status).toBe("cancelled");
    expect(Date.now() - started).toBeLessThan(3000); // sem o prazo seriam 20 turnos x 150 ms + o resto, e o limite padrão é de 280 s
    const after = hits.n;
    await settle(500);
    expect(hits.n).toBe(after);
  });

  it("encerrar o daemon aborta a execução em andamento: o modelo não é mais chamado", async () => {
    const { client, ws, hits, closeDaemon } = await setup(150);
    const run = client.request("agent.loop", { workspaceId: ws.id, prompt: "x", providers: ["nvidia"], runId: "run-3", maxTurns: 20 });
    run.catch(() => undefined);
    await settle(400);
    await closeDaemon();
    await settle(100);
    const after = hits.n;
    await settle(600);
    expect(hits.n).toBe(after);
  });
});
