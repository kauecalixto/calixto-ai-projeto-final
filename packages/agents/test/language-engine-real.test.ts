/**
 * Ponta a ponta com o LM Studio DE VERDADE: daemon real, terminais reais (um programa que ecoa o que recebe) e o modelo real.
 * Opt-in: CALIXTO_LMSTUDIO_TEST=1 (servidor em CALIXTO_LMSTUDIO_URL, modelo em CALIXTO_LMSTUDIO_MODEL; padrões do LM Studio).
 * Afirma propriedades, não texto exato: o agente recebeu inglês com a restrição preservada, a resposta voltou em português,
 * a instrução do Calixto e o aviso de relatório também passam pelo motor.
 */
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createContext, openDatabase } from "@calixto/core";
import { detectLanguage, hasNegation } from "@calixto/language";
import { AgentsClient } from "@calixto/protocol/client";
import { AgentsDaemon } from "../src/index.ts";

const URL = process.env.CALIXTO_LMSTUDIO_URL ?? "http://127.0.0.1:1234/v1";
const MODEL = process.env.CALIXTO_LMSTUDIO_MODEL ?? "cle-test";
const enabled = process.env.CALIXTO_LMSTUDIO_TEST === "1";
const up = enabled && (await fetch(`${URL}/models`, { signal: AbortSignal.timeout(2500) }).then((r) => r.ok, () => false));

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});
const until = async (check: () => boolean, ms = 60_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("condição não atendida a tempo");
};
const out = (s: string) => process.stdout.write(s + "\n");

/** O terminal quebra linhas na largura da tela (80 colunas): compara sem as quebras. */
const flat = (s: string): string => s.replace(/\r?\n/g, "");

const PT = "Corrija o erro de login em `src/auth/login.ts` e não altere o banco de dados antes de me avisar.";

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), "calixto-lang-real-"));
  const script = join(dir, "echo-agent.mjs");
  writeFileSync(
    script,
    [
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
    ].join("\n"),
  );
  const db = openDatabase(join(dir, "t.db"));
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
  const ws = await ui.request("workspace.create", { name: "Real" });
  const agent = async (name: string) => {
    const term = daemon.pty.create(ws.id, { shell: "powershell", command: `node "${script}"` });
    const node = await ui.request("node.add", { workspaceId: ws.id, kind: "agent", x: 0, y: 0, w: 360, h: 240, payload: { name, terminalId: term.id } });
    await ui.request("agent.create", { workspaceId: ws.id, nodeId: node.id, name });
    await until(() => daemon.pty.screen(ws.id, term.id).join("\n").includes("PRONTO"));
    return { term, node, screen: () => daemon.pty.screen(ws.id, term.id).join("\n") };
  };
  const configure = (settings: Record<string, unknown>) => ui.request("language.settings.set", { settings });
  return { ui, ws, agent, configure };
}

describe.skipIf(!up)(`ponta a ponta com o LM Studio REAL (${MODEL})`, () => {
  it("agent.ask: o agente recebe inglês (restrição e código preservados) e a resposta volta em português", { timeout: 180_000 }, async () => {
    const s = await setup();
    const worker = await s.agent("Worker");
    await s.configure({ enabled: true, userLang: "pt", defaultAgentLang: "en", provider: { kind: "lmstudio", baseUrl: URL, model: MODEL } });

    const r = await s.ui.request("agent.ask", { workspaceId: s.ws.id, target: "Worker", prompt: PT, timeoutMs: 30_000 });
    out(`  enviado ao agente: ${r.language?.sentToAgent}`);
    out(`  resposta mostrada:\n${r.reply.split("\n").map((l: string) => "      " + l).join("\n")}`);
    expect(r.language).toMatchObject({ promptTranslated: true, providerId: "lmstudio", fallbackReason: null });
    const sent = r.language!.sentToAgent;
    expect(detectLanguage(sent).lang).toBe("en");
    expect(sent).toContain("`src/auth/login.ts`");
    expect(hasNegation(sent, "en")).toBe(true);
    // o terminal do agente recebeu exatamente isso
    expect(flat(worker.screen())).toContain(`RECEBIDO<<${sent}>>`);
    expect(flat(worker.screen())).not.toContain(`RECEBIDO<<${PT}>>`);
    // a resposta que o usuário vê voltou em português, com o código intacto, e o original em inglês está disponível
    expect(r.language!.replyTranslated).toBe(true);
    expect(detectLanguage(r.reply).lang).toBe("pt");
    expect(r.reply).toContain("`src/auth/login.ts`");
    expect(flat(r.language!.replyOriginal ?? "")).toContain(`RECEBIDO<<${sent}>>`);
  });

  it("terminal.instruct (atribuição de responsabilidade) chega ao agente em inglês", { timeout: 120_000 }, async () => {
    const s = await setup();
    const worker = await s.agent("Worker");
    await s.configure({ enabled: true, userLang: "pt", defaultAgentLang: "en", provider: { kind: "lmstudio", baseUrl: URL, model: MODEL } });
    const msg = 'A partir de agora sua responsabilidade é "Revisão de segurança". Instruções: procure vulnerabilidades e nunca altere arquivos sem autorização.';
    const r = await s.ui.request("terminal.instruct", { workspaceId: s.ws.id, terminalId: worker.term.id, text: msg });
    expect(r.translated).toBe(true);
    await until(() => worker.screen().includes("RECEBIDO<<"));
    const line = /RECEBIDO<<([^>]*)>>/.exec(worker.screen())?.[1] ?? "";
    out(`  responsabilidade recebida: ${line}`);
    expect(detectLanguage(line).lang).toBe("en");
    expect(hasNegation(line, "en")).toBe(true);
  });

  it("aviso de relatório: o resultado de um agente em português chega ao orquestrador em inglês", { timeout: 180_000 }, async () => {
    const s = await setup();
    const worker = await s.agent("Worker");
    const lead = await s.agent("Lead");
    await s.ui.request("connection.create", { workspaceId: s.ws.id, from: lead.node.id, to: worker.node.id, kind: "comm", directed: true });
    await s.configure({ enabled: true, userLang: "pt", provider: { kind: "lmstudio", baseUrl: URL, model: MODEL }, agentLangs: { Worker: "pt", Lead: "en" } });

    const prompt = "Corrija o erro de login e não altere o banco de dados antes de me avisar.";
    const r = await s.ui.request("agent.ask", { workspaceId: s.ws.id, target: "Worker", fromNodeId: lead.node.id, prompt, timeoutMs: 1000 });
    expect(r.status).toBe("pending");
    await until(() => lead.screen().includes("finished the task"), 120_000);
    const shown = lead.screen();
    out(`  aviso recebido pelo orquestrador:\n${shown.split("\n").filter((l) => !l.includes("PRONTO")).map((l) => "      " + l).join("\n")}`);
    expect(shown).toContain('"Worker" finished the task');
    expect(shown).not.toContain("terminou a tarefa");
    // o resultado (português) foi traduzido para o inglês do orquestrador, com a restrição preservada
    expect(/(do not|don't|never)/i.test(shown)).toBe(true);
    expect(/database/i.test(shown)).toBe(true);
  });
});
