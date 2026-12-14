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
const CLI = resolve(__dirname, "../../../scripts/agent-tools/calixto.mjs");

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

const until = async (check: () => boolean | Promise<boolean>, ms = 20_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("condition not met in time");
};

/** Um "líder" (terminal real, é o token dele que o CLI usa) e um segundo terminal comum, ligado ou não ao líder. */
async function setup(connect: boolean) {
  const dir = mkdtempSync(join(tmpdir(), "calixto-resp-"));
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

  const ws = await ui.request("workspace.create", { name: "Resp" });
  const lead = daemon.pty.create(ws.id, { shell: "powershell" });
  const leadNode = await ui.request("node.add", { workspaceId: ws.id, kind: "agent", x: 0, y: 0, w: 360, h: 240, payload: { name: "Lead", terminalId: lead.id } });
  await ui.request("agent.create", { workspaceId: ws.id, nodeId: leadNode.id, name: "Lead" });
  // terminal COMUM (kind "terminal"): ainda não é agente
  const worker = daemon.pty.create(ws.id, { shell: "powershell" });
  const workerNode = await ui.request("node.add", { workspaceId: ws.id, kind: "terminal", x: 600, y: 0, w: 360, h: 240, payload: { name: "Worker", terminalId: worker.id } });
  if (connect) await ui.request("connection.create", { workspaceId: ws.id, from: leadNode.id, to: workerNode.id, kind: "comm", directed: false });

  const env = {
    ...process.env,
    CALIXTO_PIPE: pipe,
    CALIXTO_TERMINAL_ID: lead.id,
    CALIXTO_TOKEN: daemon.pty.tokenForTerminal(ws.id, lead.id)!,
    CALIXTO_WORKSPACE_ID: ws.id,
  };
  const cli = (...args: string[]) => execFileAsync("node", [CLI, ...args], { env });
  return { daemon, ui, ws, lead, leadNode, worker, workerNode, cli };
}

describe("uma IA dá responsabilidades novas a terminais que já existem", () => {
  it("responsabilidade livre num terminal comum: vira agente, grava no nó e o terminal recebe a instrução", async () => {
    const s = await setup(true);
    const out = await s.cli("role", "assign", "Worker", "Revisão de segurança", "--prompt", "Procure vulnerabilidades e liste por severidade.");
    expect(out.stdout).toContain("o terminal virou agente");

    const agents = await s.ui.request("agent.list", { workspaceId: s.ws.id });
    const agent = agents.find((a) => a.nodeId === s.workerNode.id)!;
    expect(agent).toBeTruthy();
    expect(agent.name).toBe("Worker");
    // o enum do protocolo não conhece "Revisão de segurança": vira assistant; o nome e as instruções ficam no nó e no agente
    expect(agent.role).toBe("assistant");
    const node = (await s.ui.request("node.list", { workspaceId: s.ws.id })).find((n) => n.id === s.workerNode.id)!;
    expect(node.payload).toMatchObject({ roleName: "Revisão de segurança", role: "assistant", prompt: "Procure vulnerabilidades e liste por severidade.", terminalId: s.worker.id });
    expect(agent.systemPrompt).toBe("Procure vulnerabilidades e liste por severidade.");

    // o agente que JÁ está rodando é avisado (antes só valia para o próximo início)
    // o aviso é digitado aos poucos e o terminal quebra linhas longas: olha a tela com as quebras desfeitas, até a frase inteira chegar
    const flat = () => s.daemon.pty.screen(s.ws.id, s.worker.id).join("").replace(/\s+/g, " ");
    await until(() => flat().includes('sua responsabilidade é "Revisão de segurança"') && flat().includes("Procure vulnerabilidades"));
    expect(flat()).toContain("Procure vulnerabilidades");
  }, 60_000);

  it("trocar a responsabilidade de quem já é agente; `list` mostra a responsabilidade e o estado real", async () => {
    const s = await setup(true);
    await s.cli("role", "assign", "Worker", "Documentação", "--no-notify");
    await s.cli("role", "assign", "Worker", "Testes de QA", "--no-notify");
    const agents = await s.ui.request("agent.list", { workspaceId: s.ws.id });
    expect(agents.filter((a) => a.nodeId === s.workerNode.id)).toHaveLength(1); // não duplica o agente
    const node = (await s.ui.request("node.list", { workspaceId: s.ws.id })).find((n) => n.id === s.workerNode.id)!;
    expect((node.payload as { roleName: string }).roleName).toBe("Testes de QA");

    const list = (await s.cli("list")).stdout;
    expect(list).toMatch(/name: "Worker"\s+role: Testes de QA/);
    expect(list).toMatch(/status: (ocioso|trabalhando)/);
  }, 60_000);

  it("responsabilidade salva pelo usuário (por nome) e papel embutido (pelo id)", async () => {
    const s = await setup(true);
    await s.cli("role", "create", "Auditoria LGPD", "--prompt", "Verifique dados pessoais.");
    const listed = (await s.cli("role", "list")).stdout;
    expect(listed).toContain("Auditoria LGPD");

    await s.cli("role", "assign", "Worker", "auditoria lgpd", "--no-notify"); // sem diferenciar maiúsculas
    let node = (await s.ui.request("node.list", { workspaceId: s.ws.id })).find((n) => n.id === s.workerNode.id)!;
    expect(node.payload).toMatchObject({ roleName: "Auditoria LGPD", prompt: "Verifique dados pessoais." });

    await s.cli("role", "assign", "Worker", "qa", "--no-notify");
    node = (await s.ui.request("node.list", { workspaceId: s.ws.id })).find((n) => n.id === s.workerNode.id)!;
    expect((node.payload as { role: string }).role).toBe("qa");
    const agent = (await s.ui.request("agent.list", { workspaceId: s.ws.id })).find((a) => a.nodeId === s.workerNode.id)!;
    expect(agent.role).toBe("qa");
  }, 60_000);

  it("--save guarda a responsabilidade nova para o usuário reaproveitar", async () => {
    const s = await setup(true);
    await s.cli("role", "assign", "Worker", "Revisor de contratos", "--prompt", "Leia cláusulas de risco.", "--save", "--no-notify");
    const roles = await s.ui.request("role.list", {});
    expect(roles.filter((r) => r.custom).map((r) => r.name)).toEqual(["Revisor de contratos"]);
  }, 60_000);

  it("terminal que não está ligado ao chamador é recusado e nada muda", async () => {
    const s = await setup(false);
    await expect(s.cli("role", "assign", "Worker", "Qualquer coisa")).rejects.toMatchObject({ code: 4 });
    const agents = await s.ui.request("agent.list", { workspaceId: s.ws.id });
    expect(agents.some((a) => a.nodeId === s.workerNode.id)).toBe(false);
    expect(s.daemon.pty.scrollback(s.ws.id, s.worker.id)).not.toContain("sua responsabilidade");
  }, 60_000);

  it("a IA atribui a si mesma sem digitar no próprio terminal, e nome inexistente é erro claro", async () => {
    const s = await setup(false);
    const out = await s.cli("role", "assign", "Lead", "Coordenação", "--prompt", "Divida o trabalho.");
    expect(out.stdout).toContain("é este terminal");
    expect(s.daemon.pty.scrollback(s.ws.id, s.lead.id)).not.toContain("sua responsabilidade");
    await expect(s.cli("role", "assign", "Fantasma", "X")).rejects.toMatchObject({ code: 2 });
  }, 60_000);

  it("recruit --role com texto livre cria o agente com essa responsabilidade e a entrega ao terminal novo", async () => {
    const s = await setup(false);
    const out = await s.cli("recruit", "Auditor", "--command", "echo SUBIU", "--role", "Revisão de segurança", "--prompt", "Procure vulnerabilidades.");
    expect(out.stdout).toContain("responsabilidade \"Revisão de segurança\" entregue");
    const nodes = await s.ui.request("node.list", { workspaceId: s.ws.id });
    const auditor = nodes.find((n) => (n.payload as { name?: string } | null)?.name === "Auditor")!;
    // antes a heurística transformava "Revisão de segurança" no papel embutido "security" e nada era entregue
    expect(auditor.payload).toMatchObject({ role: "assistant", roleName: "Revisão de segurança", prompt: "Procure vulnerabilidades." });
    const terminalId = (auditor.payload as { terminalId: string }).terminalId;
    await until(() => s.daemon.pty.scrollback(s.ws.id, terminalId).includes('sua responsabilidade é "Revisão de segurança"'));
  }, 90_000);
});

describe("o estado que um agente vê dos outros é o real", () => {
  it("terminal escrevendo agora = trabalhando; parado = ocioso há X; encerrado = encerrado (o estado do banco nunca muda)", async () => {
    const s = await setup(true);
    await s.cli("role", "assign", "Worker", "Fazedor", "--no-notify"); // vira agente, estado gravado no banco = "created"
    const agent = (await s.ui.request("agent.list", { workspaceId: s.ws.id })).find((a) => a.nodeId === s.workerNode.id)!;
    const dbState = agent.state;

    // escrevendo sem parar
    s.daemon.pty.write(s.ws.id, s.worker.id, "while ($true) { 'saida'; Start-Sleep -Milliseconds 100 }\r");
    await until(async () => (await s.cli("agent", "check", "Worker")).stdout.includes("trabalhando"));

    // Ctrl+C e silêncio
    s.daemon.pty.write(s.ws.id, s.worker.id, "\x03");
    await until(async () => /ocioso há \d+ s/.test((await s.cli("agent", "check", "Worker")).stdout), 30_000);
    const list = (await s.cli("agent", "list")).stdout;
    expect(list).toMatch(/Worker \[Fazedor\] \(modelo: .*estado: ocioso há/);
    // prova de que o campo antigo não servia: continua igual mesmo depois de tudo isso
    expect((await s.ui.request("agent.get", { workspaceId: s.ws.id, agentId: agent.id })).state).toBe(dbState);

    await s.daemon.pty.kill(s.ws.id, s.worker.id);
    await until(async () => (await s.cli("agent", "check", "Worker")).stdout.includes("encerrado"));
  }, 120_000);

  it("terminal.list informa quando cada terminal escreveu por último", async () => {
    const s = await setup(false);
    const before = (await s.ui.request("terminal.list", { workspaceId: s.ws.id })).find((t) => t.id === s.worker.id)!;
    expect(before.lastOutputAt).toBeTruthy();
    await new Promise((r) => setTimeout(r, 1500));
    s.daemon.pty.write(s.ws.id, s.worker.id, "echo ATIVIDADE\r");
    await until(async () => {
      const t = (await s.ui.request("terminal.list", { workspaceId: s.ws.id })).find((x) => x.id === s.worker.id)!;
      return Date.parse(t.lastOutputAt!) > Date.parse(before.lastOutputAt!) + 1000;
    });
  }, 60_000);
});
