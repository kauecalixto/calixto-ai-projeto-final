import { afterEach, describe, expect, it } from "vitest";
import { createContext, openDatabase } from "@calixto/core";
import { AgentsClient } from "@calixto/protocol/client";
import { AgentsDaemon } from "../src/index.ts";
import { PortalBridge } from "../src/portal-bridge.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

describe("PortalBridge (daemon -> app)", () => {
  it("publica o pedido, resolve com a resposta do app e rejeita com o texto do erro do app", async () => {
    const events: Array<{ event: string; params: { requestId: string; op: string; nodeId: string } }> = [];
    const bridge = new PortalBridge((e) => events.push(e as never));

    const ok = bridge.request({ op: "navigate", nodeId: "n1", url: "https://a.test" });
    expect(events[0]).toMatchObject({ event: "portal.request", params: { op: "navigate", nodeId: "n1", url: "https://a.test" } });
    expect(bridge.reply(events[0]!.params.requestId, true, { url: "https://a.test/", title: "A", status: 200 })).toBe(true);
    await expect(ok).resolves.toEqual({ url: "https://a.test/", title: "A", status: 200 });

    const bad = bridge.request({ op: "click", nodeId: "n1", selector: "#x" });
    bridge.reply(events[1]!.params.requestId, false, undefined, "nenhum elemento encontrado");
    await expect(bad).rejects.toThrow("nenhum elemento encontrado");

    // resposta repetida ou de pedido desconhecido é ignorada
    expect(bridge.reply(events[0]!.params.requestId, true, {})).toBe(false);
    expect(bridge.reply("nao-existe", true, {})).toBe(false);
  });

  it("sem resposta do app o pedido expira com uma mensagem clara (nada fica pendurado)", async () => {
    const bridge = new PortalBridge(() => undefined, 40);
    await expect(bridge.request({ op: "tree", nodeId: "n1" })).rejects.toThrow(/o app não respondeu/);
  });
});

describe("portal.* pelo daemon: o app responde, o agente nunca", () => {
  async function start() {
    const dir = mkdtempSync(join(tmpdir(), "calixto-portal-test-"));
    const db = openDatabase(join(dir, "t.db"));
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
    return { daemon, pipe, secret };
  }

  it("o app (token mestre) responde pedidos; um agente (token de terminal) não pode responder nem forjar resposta", { timeout: 60_000 }, async () => {
    const { daemon, pipe, secret } = await start();
    const app = await AgentsClient.connect(pipe, secret);
    cleanups.push(() => app.close());
    const ws = await app.request("workspace.create", { name: "Web" });
    const portal = await app.request("node.add", { workspaceId: ws.id, kind: "file", x: 0, y: 0, w: 480, h: 340, payload: { type: "portal", url: "" } });
    const note = await app.request("node.add", { workspaceId: ws.id, kind: "note", x: 0, y: 0, w: 200, h: 100 });

    // "o app": ouve portal.request e responde com o que o navegador real devolveria
    const seen: Array<{ requestId: string; op: string; nodeId: string }> = [];
    app.onEvent((e) => {
      if (e.event !== "portal.request") return;
      seen.push(e.params);
      void app.request("portal.bridgeReply", { requestId: e.params.requestId, ok: true, result: { url: `${e.params.url}/`, title: "Página", status: 200 } });
    });

    // um terminal de agente: o token dele identifica "agente", não "app"
    const term = await app.request("terminal.create", { workspaceId: ws.id, shell: "cmd" });
    cleanups.push(() => app.request("terminal.kill", { workspaceId: ws.id, terminalId: term.id }).then(() => undefined, () => undefined));
    const agentToken = daemon.pty.tokenForTerminal(ws.id, term.id)!;
    const agent = await AgentsClient.connect(pipe, agentToken);
    cleanups.push(() => agent.close());

    const nav = await agent.request("portal.navigate", { workspaceId: ws.id, nodeId: portal.id, url: "https://exemplo.test" });
    expect(nav).toMatchObject({ nodeId: portal.id, url: "https://exemplo.test/", title: "Página", status: 200 });
    expect(seen).toHaveLength(1);
    // a URL final fica gravada no nó
    const saved = (await app.request("node.list", { workspaceId: ws.id })).find((n) => n.id === portal.id)!;
    expect((saved.payload as { url: string }).url).toBe("https://exemplo.test/");

    // o agente não pode responder (nem forjar resposta de um pedido real)
    await expect(agent.request("portal.bridgeReply", { requestId: seen[0]!.requestId, ok: true, result: {} })).rejects.toMatchObject({ code: "FORBIDDEN" });

    // pedido para nó que não é portal: recusado antes de incomodar o app
    await expect(agent.request("portal.getAccessibilityTree", { workspaceId: ws.id, nodeId: note.id })).rejects.toThrow(/não é um portal/);
    expect(seen).toHaveLength(1);
    // ação sem seletor: erro de validação, sem pedido ao app
    await expect(agent.request("portal.action", { workspaceId: ws.id, nodeId: portal.id, action: "click" })).rejects.toThrow(/seletor/);
    expect(seen).toHaveLength(1);
  });
});
