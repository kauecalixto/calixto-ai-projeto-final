import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createContext, openDatabase } from "@calixto/core";
import { AgentsClient } from "@calixto/protocol/client";
import { AgentsDaemon } from "../src/index.ts";

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
  delete process.env["CALIXTO_NVIDIA_BASE_URL"];
  delete process.env["NVIDIA_API_KEY"];
});

/** Modelo falso que demora para responder (como um modelo de verdade). */
async function slowModel(delayMs: number, replies: unknown[]): Promise<string> {
  let n = 0;
  const server: Server = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      const reply = replies[Math.min(n++, replies.length - 1)];
      setTimeout(() => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(reply));
      }, delayMs);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  cleanups.push(() => new Promise<void>((r) => server.close(() => r())));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
}

describe("agent.loop pelo daemon (cliente com tempo curto, modelo lento)", () => {
  it("um modelo que demora mais que o tempo normal das requisições NÃO derruba a pergunta", async () => {
    const root = mkdtempSync(join(tmpdir(), "calixto-loop-daemon-"));
    mkdirSync(join(root, "docs"));
    writeFileSync(join(root, "docs", "a.txt"), "conteúdo do arquivo");
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    const tool = { choices: [{ message: { content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "read_file", arguments: JSON.stringify({ path: "docs/a.txt" }) } }] } }] };
    const final = { choices: [{ message: { content: "O arquivo diz: conteúdo do arquivo" } }] };
    process.env["CALIXTO_NVIDIA_BASE_URL"] = await slowModel(500, [tool, final]); // 2 chamadas x 500 ms = 1 s
    process.env["NVIDIA_API_KEY"] = "chave-falsa";

    const db = openDatabase(join(mkdtempSync(join(tmpdir(), "calixto-loop-db-")), "t.db"));
    const token = randomBytes(32).toString("hex");
    const daemon = new AgentsDaemon({ ctx: createContext(db), token });
    const pipe = await daemon.listen();
    // tempo normal de requisição de 400 ms: menor que a soma das duas chamadas ao modelo
    const client = await AgentsClient.connect(pipe, token, { timeoutMs: 400 });
    cleanups.push(async () => {
      client.close();
      await daemon.close();
      db.close();
    });

    const ws = await client.request("workspace.create", { name: "p", directory: root });
    const r = await client.request("agent.loop", { workspaceId: ws.id, prompt: "o que diz o a.txt?", providers: ["nvidia"] });
    expect(r.status).toBe("done");
    expect(r.answer).toContain("conteúdo do arquivo");
    expect(r.toolLog[0]).toMatchObject({ tool: "read_file", ok: true });
    // as demais requisições seguem com o tempo curto
    await expect(client.request("ping", {})).resolves.toEqual({ pong: true });
  });
});
