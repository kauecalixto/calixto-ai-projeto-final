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

const execFileAsync = promisify(execFile);
const token = () => randomBytes(32).toString("hex");

const CLI_SCRIPT_PATH = resolve(__dirname, "../../../scripts/agent-tools/calixto.mjs");

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function start() {
  const dir = mkdtempSync(join(tmpdir(), "calixto-agent-test-"));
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

describe("agent protocol methods", () => {
  it("CRUD operations, ask and check work over the wire", async () => {
    const s = await start();
    const c = await AgentsClient.connect(s.pipe, s.token);
    cleanups.push(() => c.close());

    const ws = await c.request("workspace.create", { name: "Agent Workspace" });
    const node = await c.request("node.add", {
      workspaceId: ws.id,
      kind: "agent",
      x: 10,
      y: 20,
      w: 100,
      h: 80,
    });

    // 1. Create agent
    const agent = await c.request("agent.create", {
      workspaceId: ws.id,
      nodeId: node.id,
      name: "Researcher 1",
      role: "researcher",
      adapter: "process",
      provider: "anthropic",
      model: "claude-3-7-sonnet",
      systemPrompt: "You are a research agent.",
      cwd: "C:\\workspace",
    });

    expect(agent).toMatchObject({
      workspaceId: ws.id,
      nodeId: node.id,
      name: "Researcher 1",
      role: "researcher",
      adapter: "process",
      provider: "anthropic",
      model: "claude-3-7-sonnet",
      systemPrompt: "You are a research agent.",
      cwd: "C:\\workspace",
      state: "idle",
    });

    // 2. Get agent
    const fetched = await c.request("agent.get", { workspaceId: ws.id, agentId: agent.id });
    expect(fetched.name).toBe("Researcher 1");

    // 3. List agents
    const list = await c.request("agent.list", { workspaceId: ws.id });
    expect(list).toHaveLength(1);
    expect(list[0]?.id).toBe(agent.id);

    // 4. Update agent
    const updated = await c.request("agent.update", {
      workspaceId: ws.id,
      agentId: agent.id,
      name: "Lead Researcher",
      role: "architect",
      state: "running",
    });
    expect(updated.name).toBe("Lead Researcher");
    expect(updated.role).toBe("architect");
    expect(updated.state).toBe("running");

    // 5. Ask agent (without connection requirement when caller is omitted)
    const askRes = await c.request("agent.ask", {
      workspaceId: ws.id,
      target: agent.id,
      prompt: "Analyze the architecture",
    });
    // The node has no terminal, so nothing could be delivered: the daemon must say so instead of faking a reply.
    expect(askRes.status).toBe("failed");
    expect(askRes.taskId).toBeDefined();
    expect(askRes.reply).toContain("terminal");

    // 6. Check agent
    const checkRes = await c.request("agent.check", {
      workspaceId: ws.id,
      agentId: agent.id,
    });
    expect(checkRes.agentId).toBe(agent.id);
    expect(checkRes.state).toBe("running");

    // 7. Delete agent
    await c.request("agent.delete", { workspaceId: ws.id, agentId: agent.id });
    const afterDelete = await c.request("agent.list", { workspaceId: ws.id });
    expect(afterDelete).toHaveLength(0);
  });

  it("AC-006.1 & AC-006.4: ask between agents requires comm connection and records event log", async () => {
    const s = await start();
    const c = await AgentsClient.connect(s.pipe, s.token);
    cleanups.push(() => c.close());

    const ws = await c.request("workspace.create", { name: "AC-006 Workspace" });
    const nodeA = await c.request("node.add", { workspaceId: ws.id, kind: "agent", x: 0, y: 0, w: 10, h: 10 });
    const nodeB = await c.request("node.add", { workspaceId: ws.id, kind: "agent", x: 20, y: 0, w: 10, h: 10 });

    const agentA = await c.request("agent.create", { workspaceId: ws.id, nodeId: nodeA.id, name: "AgentA" });
    const agentB = await c.request("agent.create", { workspaceId: ws.id, nodeId: nodeB.id, name: "AgentB" });

    // 1. Without comm connection: agent.ask is refused with FORBIDDEN (AC-006.1)
    await expect(
      c.request("agent.ask", {
        workspaceId: ws.id,
        fromAgentId: agentA.id,
        target: agentB.id,
        prompt: "Hello without connection",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    // 2. Verify that rejection was recorded in event log (AC-006.1)
    const rejectedEvents = s.db.prepare("SELECT * FROM event WHERE workspace_id = ? AND kind = 'agent.ask.rejected'").all(ws.id) as any[];
    expect(rejectedEvents.length).toBeGreaterThan(0);
    expect(rejectedEvents[0].actor).toBe(agentA.id);
    expect(JSON.parse(rejectedEvents[0].payload_json).reason).toBe("NOT_CONNECTED");

    // 3. Connect nodeA -> nodeB with comm
    const conn = await c.request("connection.create", {
      workspaceId: ws.id,
      from: nodeA.id,
      to: nodeB.id,
      kind: "comm",
      directed: true,
    });
    expect(conn.id).toBeDefined();

    // 4. Now agent.ask succeeds!
    const res = await c.request("agent.ask", {
      workspaceId: ws.id,
      fromAgentId: agentA.id,
      target: agentB.id,
      prompt: "Hello connected agent",
    });
    expect(res.status).toBe("failed"); // authorized (comm connection) but the target node has no terminal to receive it
    expect(res.taskId).toBeDefined();

    // 5. Verify message recorded origin, destination, time and task (AC-006.4)
    const commEvents = s.db.prepare("SELECT * FROM event WHERE workspace_id = ? AND kind = 'agent.ask'").all(ws.id) as any[];
    expect(commEvents.length).toBeGreaterThan(0);
    const commEvent = commEvents[commEvents.length - 1];
    expect(commEvent.actor).toBe(agentA.id);
    expect(commEvent.task_id).toBe(res.taskId);
    expect(commEvent.ts).toBeDefined();
    const payload = JSON.parse(commEvent.payload_json);
    expect(payload.target).toBe(agentB.id);
    expect(payload.prompt).toBe("Hello connected agent");
  });
});

describe("calixto CLI tool", () => {
  it("fails with exit code 1 when required env vars are missing", async () => {
    try {
      await execFileAsync("node", [CLI_SCRIPT_PATH, "ask", "target", "prompt"], {
        env: { ...process.env, CALIXTO_LANG: "en", CALIXTO_PIPE: "", CALIXTO_TERMINAL_ID: "", CALIXTO_TOKEN: "" },
      });
      expect.unreachable("should have failed");
    } catch (err: any) {
      expect(err.code).toBe(1);
      expect(err.stderr).toContain("Missing required environment variable(s)");
    }
  });

  it("a mensagem para pessoas (fora do Calixto) sai no idioma do sistema; o resto da saída não é traduzido", async () => {
    const run = async (env: Record<string, string>) => {
      try {
        await execFileAsync("node", [CLI_SCRIPT_PATH, "ask", "target", "prompt"], {
          env: { ...process.env, CALIXTO_LANG: "", LC_ALL: "", LC_MESSAGES: "", LANG: "", ...env, CALIXTO_PIPE: "", CALIXTO_TERMINAL_ID: "", CALIXTO_TOKEN: "" },
        });
        return { code: 0, err: "" };
      } catch (e: any) {
        return { code: e.code as number, err: String(e.stderr) };
      }
    };
    expect((await run({ CALIXTO_LANG: "ja" })).err).toContain("必要な環境変数がありません");
    expect((await run({ LANG: "pt_BR.UTF-8" })).err).toContain("Variável(is) de ambiente obrigatória(s) ausente(s)");
    expect((await run({ LANG: "de_DE.UTF-8" })).err).toContain("Erforderliche Umgebungsvariable(n) fehlen");
    expect((await run({ CALIXTO_LANG: "zh", LANG: "pt_BR" })).err).toContain("缺少必需的环境变量"); // CALIXTO_LANG vence o sistema
    // idioma desconhecido ou nada definido: inglês, o texto de sempre; o código de saída é sempre 1
    for (const env of [{}, { LANG: "xx_XX" }, { CALIXTO_LANG: "../../etc" }]) {
      const r = await run(env);
      expect(r.code).toBe(1);
      expect(r.err).toContain("Missing required environment variable(s)");
    }
    // os nomes das variáveis (conteúdo técnico) nunca são traduzidos
    expect((await run({ CALIXTO_LANG: "ja" })).err).toMatch(/CALIXTO_PIPE, CALIXTO_TERMINAL_ID, CALIXTO_TOKEN/);
  });

  it("ask, check and notes commands work against real daemon", async () => {
    const s = await start();
    const c = await AgentsClient.connect(s.pipe, s.token);
    cleanups.push(() => c.close());

    const ws = await c.request("workspace.create", { name: "CLI Workspace" });
    await c.request("appState.set", { key: "activeWorkspaceId", value: ws.id });

    // Create an agent node and agent
    const node = await c.request("node.add", {
      workspaceId: ws.id,
      kind: "agent",
      x: 0,
      y: 0,
      w: 10,
      h: 10,
    });
    const agent = await c.request("agent.create", {
      workspaceId: ws.id,
      nodeId: node.id,
      name: "Reviewer",
      role: "reviewer",
    });

    // Create a note node
    const noteNode = await c.request("node.add", {
      workspaceId: ws.id,
      kind: "note",
      x: 10,
      y: 10,
      w: 20,
      h: 20,
      payload: { text: "Initial Note Content" },
    });

    const env = {
      ...process.env,
      CALIXTO_PIPE: s.pipe,
      CALIXTO_TERMINAL_ID: "term-1",
      CALIXTO_TOKEN: s.token,
      CALIXTO_WORKSPACE_ID: ws.id,
    };

    // 1. calixto ask
    // (no terminal behind this agent: the CLI must fail loudly, not print a made-up reply)
    await expect(execFileAsync("node", [CLI_SCRIPT_PATH, "ask", agent.name, "Check tests"], { env })).rejects.toMatchObject({
      code: 5,
      stderr: expect.stringContaining("terminal"),
    });

    // 2. calixto check
    const checkOut = await execFileAsync("node", [CLI_SCRIPT_PATH, "check", agent.name], { env });
    expect(checkOut.stdout.trim()).toBe("idle");

    // 3. calixto notes list
    const notesListOut = await execFileAsync("node", [CLI_SCRIPT_PATH, "notes", "list"], { env });
    expect(notesListOut.stdout).toContain(noteNode.id);
    expect(notesListOut.stdout).toContain("Initial Note Content");

    // 4. calixto notes read
    const noteReadOut = await execFileAsync("node", [CLI_SCRIPT_PATH, "notes", "read", noteNode.id], { env });
    expect(noteReadOut.stdout.trim()).toBe("Initial Note Content");

    // 5. calixto notes write
    const noteWriteOut = await execFileAsync("node", [CLI_SCRIPT_PATH, "notes", "write", noteNode.id, "Updated by CLI"], { env });
    expect(noteWriteOut.stdout).toContain("updated");

    // 6. verify note was updated
    const verifyNoteRead = await execFileAsync("node", [CLI_SCRIPT_PATH, "notes", "read", noteNode.id], { env });
    expect(verifyNoteRead.stdout.trim()).toBe("Updated by CLI");
  });

  it("comprehensive suite of calixto CLI commands (components, agents, tasks, locks, connections, runtimes)", async () => {
    const s = await start();
    const c = await AgentsClient.connect(s.pipe, s.token);
    cleanups.push(() => c.close());

    const ws = await c.request("workspace.create", { name: "Full CLI Suite" });
    await c.request("appState.set", { key: "activeWorkspaceId", value: ws.id });

    const env = {
      ...process.env,
      CALIXTO_PIPE: s.pipe,
      CALIXTO_TERMINAL_ID: "term-cli-test",
      CALIXTO_TOKEN: s.token,
      CALIXTO_WORKSPACE_ID: ws.id,
    };

    // 1. component list (initially 0 components)
    const compInit = await execFileAsync("node", [CLI_SCRIPT_PATH, "component", "list"], { env });
    expect(compInit.stdout).toContain("Nenhum componente encontrado");

    // 2. agent create
    const agentCreateOut = await execFileAsync("node", [CLI_SCRIPT_PATH, "agent", "create", "DevAgent", "--role", "developer"], { env });
    expect(agentCreateOut.stdout).toContain("Agente criado com sucesso: DevAgent");

    // 3. agent list
    const agentListOut = await execFileAsync("node", [CLI_SCRIPT_PATH, "agent", "list"], { env });
    expect(agentListOut.stdout).toContain("DevAgent");
    expect(agentListOut.stdout).toContain("developer");

    // 4. agent get
    const agentGetOut = await execFileAsync("node", [CLI_SCRIPT_PATH, "agent", "get", "DevAgent"], { env });
    expect(agentGetOut.stdout).toContain("Agente: DevAgent");
    expect(agentGetOut.stdout).toContain("Papel: developer");

    // 5. component list (now has 1 component)
    const compAfterAgent = await execFileAsync("node", [CLI_SCRIPT_PATH, "component", "list"], { env });
    expect(compAfterAgent.stdout).toContain("Componentes no workspace (1):");
    expect(compAfterAgent.stdout).toContain("AGENT");

    // 6. task send (async)
    const taskSendOut = await execFileAsync("node", [CLI_SCRIPT_PATH, "task", "send", "DevAgent", "Build feature X", "--async"], { env });
    expect(taskSendOut.stdout).toContain("Tarefa enviada com ID:");
    const taskIdMatch = taskSendOut.stdout.match(/Tarefa enviada com ID: (\S+)/);
    expect(taskIdMatch).not.toBeNull();
    const taskId = taskIdMatch![1]!;

    // 7. task result
    const taskResultOut = await execFileAsync("node", [CLI_SCRIPT_PATH, "task", "result", taskId], { env });
    expect(taskResultOut.stdout).toContain(taskId);
    expect(taskResultOut.stdout).toContain("Status:");

    // 8. task list
    const taskListOut = await execFileAsync("node", [CLI_SCRIPT_PATH, "task", "list"], { env });
    expect(taskListOut.stdout).toContain(taskId);

    // 9. task workflow (multi-agent delegation pipeline)
    const workflowOut = await execFileAsync("node", [CLI_SCRIPT_PATH, "task", "workflow", "Implement OAuth2 authentication"], { env });
    expect(workflowOut.stdout).toContain("Fluxo coordenado iniciado com sucesso!");
    expect(workflowOut.stdout).toContain("Planejamento e Decomposição");
    expect(workflowOut.stdout).toContain("Implementação Técnica");
    expect(workflowOut.stdout).toContain("Garantia de Qualidade e Testes");
    expect(workflowOut.stdout).toContain("Revisão e Auditoria de Código");
    expect(workflowOut.stdout).toContain("Consolidação e Entrega");

    // 10. file lock acquire, list, release
    const lockAcqOut = await execFileAsync("node", [CLI_SCRIPT_PATH, "lock", "acquire", "src/auth.ts"], { env });
    expect(lockAcqOut.stdout).toContain("Lock adquirido com sucesso para 'src/auth.ts'");

    const lockListOut = await execFileAsync("node", [CLI_SCRIPT_PATH, "lock", "list"], { env });
    expect(lockListOut.stdout).toContain("src/auth.ts");

    const lockRelOut = await execFileAsync("node", [CLI_SCRIPT_PATH, "lock", "release", "src/auth.ts"], { env });
    expect(lockRelOut.stdout).toContain("Lock liberado para 'src/auth.ts'");

    // 11. connect components
    // Create a note component to connect with agent
    const noteNode = await c.request("node.add", {
      workspaceId: ws.id,
      kind: "note",
      x: 30,
      y: 30,
      w: 20,
      h: 20,
      payload: { text: "# Spec\nOAuth flow details" }
    });
    const noteList = await execFileAsync("node", [CLI_SCRIPT_PATH, "notes", "list"], { env });
    expect(noteList.stdout).toContain("Spec");

    // Get DevAgent node
    const devAgent = (await c.request("agent.list", { workspaceId: ws.id }))[0]!;
    const connectOut = await execFileAsync("node", [CLI_SCRIPT_PATH, "connect", devAgent.nodeId, noteNode.id, "--kind", "ref"], { env });
    expect(connectOut.stdout).toContain("Conexão 'ref' criada");

    // 12. runtime list and detect
    const runtimeListOut = await execFileAsync("node", [CLI_SCRIPT_PATH, "runtime", "list"], { env });
    expect(runtimeListOut.stdout).toContain("local");
    expect(runtimeListOut.stdout).toContain("wsl");
    expect(runtimeListOut.stdout).toContain("tmux");
    expect(runtimeListOut.stdout).toContain("docker");
    expect(runtimeListOut.stdout).toContain("ssh");

    const runtimeDetectOut = await execFileAsync("node", [CLI_SCRIPT_PATH, "runtime", "detect", "local"], { env });
    expect(runtimeDetectOut.stdout).toContain("local");

    // 13. agent stop
    const agentStopOut = await execFileAsync("node", [CLI_SCRIPT_PATH, "agent", "stop", "DevAgent"], { env });
    expect(agentStopOut.stdout).toContain("encerrado e removido");
  });
});