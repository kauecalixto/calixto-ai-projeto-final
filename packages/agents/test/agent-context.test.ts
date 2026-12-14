import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createContext, openDatabase } from "@calixto/core";
import { AgentsClient } from "@calixto/protocol/client";
import { AgentsDaemon } from "../src/index.ts";

const token = () => randomBytes(32).toString("hex");

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function start() {
  const dir = mkdtempSync(join(tmpdir(), "calixto-context-test-"));
  const dbPath = join(dir, "t.db");
  const db = openDatabase(dbPath);
  const secret = token();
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

describe("Canvas Node Semantics & Orchestration (Requirement 5)", () => {
  it("injects authorized context from connected 'ref' notes into agent execution", async () => {
    const s = await start();
    const c = await AgentsClient.connect(s.pipe, s.token);
    cleanups.push(() => c.close());

    const ws = await c.request("workspace.create", { name: "Context Workspace" });

    // 1. Create Agent Node and Entity
    const agentNode = await c.request("node.add", {
      workspaceId: ws.id,
      kind: "agent",
      x: 300,
      y: 100,
      w: 200,
      h: 150,
      payload: { name: "Security Engineer", role: "security" },
    });
    const agent = await c.request("agent.create", {
      workspaceId: ws.id,
      nodeId: agentNode.id,
      name: "Security Engineer",
      role: "security",
    });

    // 2. Create Note Node containing authorized architectural guidelines
    const noteNode = await c.request("node.add", {
      workspaceId: ws.id,
      kind: "note",
      x: 50,
      y: 100,
      w: 180,
      h: 140,
      payload: {
        title: "Regras de Segurança",
        text: "DIRETRIZ OBRIGATÓRIA: Nunca commitar credenciais no repositório. Use o cofre DPAPI.",
      },
    });

    // 3. Connect Note -> Agent with 'ref'
    const refConn = await c.request("connection.create", {
      workspaceId: ws.id,
      from: noteNode.id,
      to: agentNode.id,
      kind: "ref",
      directed: true,
    });
    expect(refConn.kind).toBe("ref");

    // 4. Send task to agent via agent.ask
    const askResult = await c.request("agent.ask", {
      workspaceId: ws.id,
      target: agent.id,
      prompt: "Valide as regras de armazenamento de senhas.",
    });
    expect(askResult.status).toBe("failed"); // context was enriched and logged, but the node has no terminal

    // 5. Verify that event log recorded enriched context delivery
    const events = s.db
      .prepare("SELECT * FROM event WHERE workspace_id = ? AND kind = 'agent.ask'")
      .all(ws.id) as Array<{ payload_json: string }>;
    expect(events.length).toBeGreaterThan(0);
    const firstEvent = events[0];
    expect(firstEvent).toBeDefined();
    const eventPayload = JSON.parse(firstEvent!.payload_json);
    expect(eventPayload.enriched).toBe(true);
    expect(eventPayload.target).toBe(agent.id);
  });
});
