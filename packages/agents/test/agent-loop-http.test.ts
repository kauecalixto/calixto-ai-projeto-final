import { afterEach, describe, expect, it } from "vitest";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { RotatingModelClient, buildRotation, createOpenAiCompatClient, createWorkspaceTools, runAgentLoop } from "../src/loop/index.ts";
import { cleanWorkspaces, makeWorkspace } from "./loop-helpers.ts";

/** Servidor HTTP de verdade que fala o protocolo de chat com ferramentas; registra o que o cliente mandou. */
interface Fake {
  server: Server;
  url: string;
  hits: { auth: string | undefined; body: any }[];
}
const servers: Server[] = [];
afterEach(async () => {
  cleanWorkspaces();
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(() => r(null)))));
});

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => resolve(data));
  });
}

async function fakeProvider(respond: (body: any, n: number) => { status: number; json: unknown }): Promise<Fake> {
  const hits: Fake["hits"] = [];
  const server = createServer(async (req, res) => {
    const body = JSON.parse(await readBody(req));
    hits.push({ auth: req.headers.authorization, body });
    const out = respond(body, hits.length - 1);
    res.writeHead(out.status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(out.json));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  servers.push(server);
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, hits };
}

const toolTurn = (name: string, args: unknown) => ({
  status: 200,
  json: { choices: [{ message: { content: null, tool_calls: [{ id: "call_1", type: "function", function: { name, arguments: JSON.stringify(args) } }] } }], usage: { prompt_tokens: 10, completion_tokens: 3 } },
});
const textTurn = (text: string) => ({ status: 200, json: { choices: [{ message: { content: text } }] } });

describe("cliente de API real (HTTP) + loop", () => {
  it("fluxo completo: pede ferramenta, recebe o resultado no formato certo e conclui", async () => {
    const root = makeWorkspace({ "dados.txt": "o valor é 42" });
    const fake = await fakeProvider((body, n) => (n === 0 ? toolTurn("read_file", { path: "dados.txt" }) : textTurn("O valor é 42.")));
    const client = createOpenAiCompatClient({ id: "fake/x", baseUrl: fake.url, model: "m1", apiKey: "chave-de-teste-123" });
    const r = await runAgentLoop({ model: client, tools: createWorkspaceTools(root), prompt: "qual o valor?" });

    expect(r).toMatchObject({ status: "done", answer: "O valor é 42.", turns: 2 });
    expect(fake.hits[0]!.auth).toBe("Bearer chave-de-teste-123");
    expect(fake.hits[0]!.body.model).toBe("m1");
    expect(fake.hits[0]!.body.tools.map((t: any) => t.function.name).sort()).toEqual(["list_files", "read_file", "scan_secrets"]);
    // 2ª chamada: o assistente com tool_calls e a resposta da ferramenta ligada pelo tool_call_id
    const msgs = fake.hits[1]!.body.messages;
    expect(msgs.find((m: any) => m.role === "assistant").tool_calls[0].function.name).toBe("read_file");
    const toolMsg = msgs.find((m: any) => m.role === "tool");
    expect(toolMsg.tool_call_id).toBe("call_1");
    expect(toolMsg.content).toContain("o valor é 42");
  });

  it("argumentos que não são JSON válido chegam como recusa, não derrubam o loop", async () => {
    const root = makeWorkspace({ "a.txt": "x" });
    const fake = await fakeProvider((_b, n) =>
      n === 0
        ? { status: 200, json: { choices: [{ message: { content: null, tool_calls: [{ id: "c", type: "function", function: { name: "read_file", arguments: "{quebrado" } }] } }] } }
        : textTurn("ok"),
    );
    const client = createOpenAiCompatClient({ id: "fake/x", baseUrl: fake.url, model: "m", apiKey: "k" });
    const r = await runAgentLoop({ model: client, tools: createWorkspaceTools(root), prompt: "x" });
    expect(r.status).toBe("done");
    expect(r.toolLog[0]).toMatchObject({ ok: false, refusedReason: "argumentos inválidos" });
  });

  it("rodízio de verdade: o primeiro provedor responde 429, o segundo conclui a mesma conversa", async () => {
    const root = makeWorkspace({ "a.txt": "conteúdo" });
    const limited = await fakeProvider(() => ({ status: 429, json: { error: { message: "quota exceeded" } } }));
    const healthy = await fakeProvider((_b, n) => (n === 0 ? toolTurn("list_files", {}) : textTurn("tem a.txt")));
    const rot = new RotatingModelClient([
      { client: createOpenAiCompatClient({ id: "google/flash", baseUrl: limited.url, model: "m", apiKey: "k1" }) },
      { client: createOpenAiCompatClient({ id: "groq/llama", baseUrl: healthy.url, model: "m", apiKey: "k2" }) },
    ]);
    const r = await runAgentLoop({ model: rot, tools: createWorkspaceTools(root), prompt: "o que tem aqui?" });
    expect(r).toMatchObject({ status: "done", answer: "tem a.txt" });
    expect(r.models).toEqual(["groq/llama", "groq/llama"]);
    expect(limited.hits).toHaveLength(1); // ficou de molho: não foi chamado de novo no turno 2
    expect(healthy.hits).toHaveLength(2);
  });

  it("erro do servidor: status e trecho da resposta aparecem, a chave NÃO", async () => {
    const fake = await fakeProvider(() => ({ status: 401, json: { error: "invalid key" } }));
    const client = createOpenAiCompatClient({ id: "fake/x", baseUrl: fake.url, model: "m", apiKey: "CHAVE-SECRETA-XYZ" });
    const err = await client.chat({ messages: [{ role: "user", content: "x" }], tools: [] }).catch((e) => e);
    expect(err.status).toBe(401);
    expect(err.message).toContain("HTTP 401");
    expect(err.message).not.toContain("CHAVE-SECRETA-XYZ");
  });

  it("buildRotation: pula provedor sem chave, usa a ordem pedida e falha claro sem nenhuma chave", () => {
    const keys: Record<string, string> = { groq: "k" };
    const rot = buildRotation(["google", "groq"], (p) => keys[p] ?? null);
    expect(rot.id.startsWith("groq/")).toBe(true);
    expect(() => buildRotation(["google", "groq"], () => null)).toThrow(/nenhuma chave/);
    expect(() => buildRotation(["inexistente"], () => "k")).toThrow(/sem suporte/);
  });
});
