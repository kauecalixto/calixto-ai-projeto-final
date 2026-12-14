import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createContext, openDatabase, type Db } from "@calixto/core";
import { AgentsClient } from "@calixto/protocol/client";
import { AgentsDaemon } from "../src/index.ts";

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

const until = async (check: () => boolean | Promise<boolean>, ms = 30_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("condition not met in time");
};

// ---------- servidor HTTP real no papel do LM Studio (traduz com um dicionário fixo, nos dois sentidos) ----------
const PT = "Corrija o erro de login e não altere o banco de dados.";
const EN = "Fix the login error and do not change the database.";
const translate = (s: string): string => (s.includes(PT) ? s.split(PT).join(EN) : s.includes(EN) ? s.split(EN).join(PT) : s);

interface Fake {
  readonly url: string;
  readonly chats: string[];
  close(): Promise<void>;
}
async function startFake(): Promise<Fake> {
  const chats: string[] = [];
  const server: Server = createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on("data", (c: Buffer) => parts.push(c));
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      if (req.url?.endsWith("/models")) return void res.end(JSON.stringify({ data: [{ id: "m" }] }));
      const body = Buffer.concat(parts).toString("utf8");
      chats.push(body);
      const user = (JSON.parse(body) as { messages: Array<{ role: string; content: string }> }).messages.filter((m) => m.role === "user").pop()?.content ?? "";
      res.end(JSON.stringify({ choices: [{ message: { content: translate(user) } }], usage: { total_tokens: 11 } }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as { port: number }).port;
  let closed = false;
  const close = () => (closed ? Promise.resolve() : new Promise<void>((r) => ((closed = true), server.close(() => r()))));
  cleanups.push(close);
  return { url: `http://127.0.0.1:${port}/v1`, chats, close };
}

/** O "agente" é um programa Node de verdade num terminal de verdade: imprime tudo o que recebe. */
async function setup(agentScript?: string) {
  const dir = mkdtempSync(join(tmpdir(), "calixto-lang-"));
  const script = join(dir, "echo-agent.mjs");
  writeFileSync(
    script,
    agentScript ??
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
  const ws = await ui.request("workspace.create", { name: "Idiomas" });
  const term = daemon.pty.create(ws.id, { shell: "powershell", command: `node "${script}"` });
  const node = await ui.request("node.add", { workspaceId: ws.id, kind: "agent", x: 0, y: 0, w: 360, h: 240, payload: { name: "Worker", terminalId: term.id } });
  await ui.request("agent.create", { workspaceId: ws.id, nodeId: node.id, name: "Worker" });
  await until(() => daemon.pty.screen(ws.id, term.id).join("\n").includes("PRONTO"));
  const ask = (prompt: string) => ui.request("agent.ask", { workspaceId: ws.id, target: "Worker", prompt, timeoutMs: 15_000 });
  const screen = () => daemon.pty.screen(ws.id, term.id).join("\n");
  const configure = (settings: Record<string, unknown>) => ui.request("language.settings.set", { settings });
  /** Outro agente com terminal real (o mesmo programa que ecoa o que recebe). */
  const addEchoAgent = async (name: string) => {
    const t = daemon.pty.create(ws.id, { shell: "powershell", command: `node "${script}"` });
    const n = await ui.request("node.add", { workspaceId: ws.id, kind: "agent", x: 400, y: 0, w: 360, h: 240, payload: { name, terminalId: t.id } });
    await ui.request("agent.create", { workspaceId: ws.id, nodeId: n.id, name });
    await until(() => daemon.pty.screen(ws.id, t.id).join("\n").includes("PRONTO"));
    return { term: t, node: n, screen: () => daemon.pty.screen(ws.id, t.id).join("\n") };
  };
  /** Terminal comum (shell/programa) SEM agente. */
  const addPlainTerminal = async () => {
    const t = daemon.pty.create(ws.id, { shell: "powershell", command: `node "${script}"` });
    await until(() => daemon.pty.screen(ws.id, t.id).join("\n").includes("PRONTO"));
    return { term: t, screen: () => daemon.pty.screen(ws.id, t.id).join("\n") };
  };
  return { daemon, db, ui, ws, node, term, ask, screen, configure, addEchoAgent, addPlainTerminal };
}

const provider = (url: string) => ({ kind: "lmstudio", baseUrl: url, model: "qwen" });

describe("Calixto Language Engine integrado ao orquestrador (daemon e terminal reais)", () => {
  it("desligado por padrão: o agente recebe exatamente o que foi pedido e nada muda no resultado", async () => {
    const s = await setup();
    const r = await s.ask(PT);
    expect(r.status).toBe("completed");
    expect(r.reply).toContain(`RECEBIDO<<${PT}>>`);
    expect(r.language).toBeUndefined();
    const st = await s.ui.request("language.settings.get", {});
    expect(st.settings).toMatchObject({ enabled: false, optimize: false });
  });

  it("ligado: o agente recebe em inglês, a resposta volta em português e o original fica disponível", async () => {
    const s = await setup();
    const fake = await startFake();
    await s.configure({ enabled: true, userLang: "pt", defaultAgentLang: "en", provider: provider(fake.url) });
    const r = await s.ask(PT);

    // o terminal do agente recebeu inglês
    expect(s.screen()).toContain(`RECEBIDO<<${EN}>>`);
    expect(s.screen()).not.toContain(`RECEBIDO<<${PT}>>`);
    // a resposta mostrada ao usuário voltou em português, e o texto original (inglês) é consultável
    expect(r.status).toBe("completed");
    expect(r.reply).toContain(`RECEBIDO<<${PT}>>`);
    expect(r.language).toMatchObject({ promptTranslated: true, replyTranslated: true, providerId: "lmstudio", fallbackReason: null });
    expect(r.language!.sentToAgent).toBe(EN);
    expect(r.language!.replyOriginal).toContain(`RECEBIDO<<${EN}>>`);
    expect(r.language!.tokensBefore).toBeGreaterThan(0);
    // o pedido original NÃO foi alterado: a tarefa guarda o texto em português
    const tasks = s.db.prepare("SELECT instructions FROM task").all() as Array<{ instructions: string }>;
    expect(tasks.some((t) => t.instructions === PT)).toBe(true);
    expect(tasks.some((t) => t.instructions === EN)).toBe(false);
    // métricas
    const m = await s.ui.request("language.metrics", {});
    expect(m.snapshot).toMatchObject({ translations: 2, failures: 0 });
    expect(m.recent.length).toBeGreaterThanOrEqual(2);
  });

  it("só a RESPOSTA vai ao tradutor: o eco da pergunta e as linhas de status da interface do agente ficam de fora", async () => {
    // um agente de tela cheia de mentira: repete a pergunta no prompt ("❯"), responde, e desenha a barra de status
    const tui = [
      "process.stdin.setEncoding('utf8');",
      "let buf = '';",
      "process.stdin.on('data', (d) => {",
      "  buf += d; let i;",
      "  while ((i = buf.search(/[\\r\\n]/)) >= 0) {",
      "    const line = buf.slice(0, i); buf = buf.slice(i + 1);",
      "    if (!line.trim()) continue;",
      "    console.log('❯ ' + line);",
      "    console.log('● RESPOSTA<<' + line + '>>');",
      "    console.log('✻ Brewed for 1s');",
      "    console.log('  ? for shortcuts');",
      "  }",
      "});",
      "console.log('PRONTO');",
    ].join("\n");
    const s = await setup(tui);
    const fake = await startFake();
    await s.configure({ enabled: true, userLang: "pt", defaultAgentLang: "en", provider: provider(fake.url) });
    const r = await s.ask(PT);
    expect(r.status).toBe("completed");
    // nenhum pedido ao provedor levou o eco "❯ …" nem a linha de status
    for (const body of fake.chats) {
      expect(body).not.toContain("Brewed for");
      expect(body).not.toContain("? for shortcuts");
      expect(body).not.toContain("❯");
    }
    // o que o usuário vê é só a resposta traduzida; o original consultável também é só a resposta
    expect(r.reply).toContain(`RESPOSTA<<${PT}>>`);
    expect(r.reply).not.toMatch(/Brewed|for shortcuts|❯/);
    expect(r.language!.replyTranslated).toBe(true);
    expect(r.language!.replyOriginal).toContain(`RESPOSTA<<${EN}>>`);
    expect(r.language!.replyOriginal).not.toMatch(/Brewed|for shortcuts|❯/);
  });

  it("código e comando no pedido seguem intactos até o agente e nunca chegam ao provedor", async () => {
    const s = await setup();
    const fake = await startFake();
    await s.configure({ enabled: true, provider: provider(fake.url) });
    const r = await s.ask(`${PT} Veja \`src/auth.ts\`.`);
    expect(r.language!.sentToAgent).toContain(`${EN} Veja \`src/auth.ts\`.`.replace("Veja", "Veja"));
    expect(fake.chats.join("\n")).not.toContain("auth.ts");
  });

  it("provedor fora do ar: o pedido segue no idioma original e o terminal continua funcionando", async () => {
    const s = await setup();
    const fake = await startFake();
    const url = fake.url;
    await fake.close();
    await s.configure({ enabled: true, provider: provider(url) });
    const r = await s.ask(PT);
    expect(r.status).toBe("completed");
    expect(r.reply).toContain(`RECEBIDO<<${PT}>>`);
    expect(r.language).toMatchObject({ promptTranslated: false, fallbackReason: "no-provider" });
    const m = await s.ui.request("language.metrics", {});
    expect(m.snapshot).toMatchObject({ failures: 1 });
  });

  it("provedor escolhido mas incompleto (sem modelo) fica inativo: ninguém é chamado e o pedido segue no original", async () => {
    const s = await setup();
    const fake = await startFake();
    const saved = await s.configure({ enabled: true, provider: { kind: "lmstudio", baseUrl: fake.url, model: "" } });
    expect((saved.settings.provider as { kind: string }).kind).toBe("lmstudio"); // a escolha foi guardada
    const r = await s.ask(PT);
    expect(r.reply).toContain(`RECEBIDO<<${PT}>>`);
    expect(r.language).toMatchObject({ promptTranslated: false, fallbackReason: "no-provider" });
    expect(fake.chats).toHaveLength(0);
    // completar o modelo ativa o provedor na hora
    await s.configure({ provider: { model: "qwen" } });
    const r2 = await s.ask(PT);
    expect(r2.language).toMatchObject({ promptTranslated: true, providerId: "lmstudio" });
  });

  it("idioma por agente: 'original' desliga a tradução só para aquele agente", async () => {
    const s = await setup();
    const fake = await startFake();
    await s.configure({ enabled: true, provider: provider(fake.url), agentLangs: { Worker: "original" } });
    const r = await s.ask(PT);
    expect(r.reply).toContain(`RECEBIDO<<${PT}>>`);
    expect(fake.chats).toHaveLength(0);
    // trocar o idioma do agente no meio da sessão vale na hora, sem reiniciar nada
    await s.configure({ agentLangs: { Worker: "en" } });
    const r2 = await s.ask(PT);
    expect(r2.language).toMatchObject({ promptTranslated: true });
  });

  it("orçamento de tokens com bloqueio: nada é enviado ao agente e o motivo é explicado", async () => {
    const s = await setup();
    await s.configure({ optimize: true, tokenBudget: { perAgent: 1, policy: "block" } });
    const before = s.screen();
    const r = await s.ask(PT);
    expect(r.status).toBe("failed");
    expect(r.reply).toContain("orçamento de tokens");
    expect(s.screen()).toBe(before);
  });

  it("só otimizar (sem traduzir): remove redundância, mede os tokens e o agente recebe o texto enxuto", async () => {
    const s = await setup();
    await s.configure({ enabled: false, optimize: true, defaultAgentLang: "original" });
    const redundant = `${PT}\n\n${PT}\n\n${PT}`;
    const r = await s.ask(redundant);
    expect(r.language).toMatchObject({ promptTranslated: false, promptOptimized: true });
    expect(r.language!.tokensAfter).toBeLessThan(r.language!.tokensBefore);
    expect(r.language!.sentToAgent).toBe(PT);
  });

  describe("instrução do Calixto ao agente (terminal.instruct): atribuição de responsabilidade", () => {
    it("desligado: o agente recebe exatamente o texto, como sempre foi", async () => {
      const s = await setup();
      const r = await s.ui.request("terminal.instruct", { workspaceId: s.ws.id, terminalId: s.term.id, text: PT });
      expect(r).toEqual({ translated: false, fallbackReason: null });
      await until(() => s.screen().includes(`RECEBIDO<<${PT}>>`));
    });

    it("ligado: o agente recebe no idioma dele; terminal comum (sem agente) NUNCA é traduzido; falha do motor entrega o original", async () => {
      const s = await setup();
      const fake = await startFake();
      await s.configure({ enabled: true, provider: provider(fake.url) });
      const plain = await s.addPlainTerminal();

      const r = await s.ui.request("terminal.instruct", { workspaceId: s.ws.id, terminalId: s.term.id, text: PT });
      expect(r).toMatchObject({ translated: true });
      await until(() => s.screen().includes(`RECEBIDO<<${EN}>>`));
      expect(s.screen()).not.toContain(`RECEBIDO<<${PT}>>`);

      const callsBefore = fake.chats.length;
      const p = await s.ui.request("terminal.instruct", { workspaceId: s.ws.id, terminalId: plain.term.id, text: PT });
      expect(p.translated).toBe(false);
      await until(() => plain.screen().includes(`RECEBIDO<<${PT}>>`));
      expect(fake.chats).toHaveLength(callsBefore); // o provedor nem foi chamado

      await fake.close();
      const down = await s.ui.request("terminal.instruct", { workspaceId: s.ws.id, terminalId: s.term.id, text: `${PT} Obrigado.` });
      expect(down.translated).toBe(false);
      await until(() => s.screen().includes(`RECEBIDO<<${PT} Obrigado.>>`));
    });

    it("orçamento estourado NÃO bloqueia a instrução do Calixto", async () => {
      const s = await setup();
      const fake = await startFake();
      await s.configure({ enabled: true, provider: provider(fake.url), tokenBudget: { perAgent: 1, policy: "block" } });
      await s.ui.request("terminal.instruct", { workspaceId: s.ws.id, terminalId: s.term.id, text: PT });
      await until(() => s.screen().includes("RECEBIDO<<"));
    });
  });

  describe("aviso de relatório entre agentes de idiomas diferentes", () => {
    it("o resultado chega ao orquestrador no idioma DELE e o aviso é escrito nesse idioma", { timeout: 120_000 }, async () => {
      const s = await setup();
      const fake = await startFake();
      const lead = await s.addEchoAgent("Lead");
      await s.ui.request("connection.create", { workspaceId: s.ws.id, from: lead.node.id, to: s.node.id, kind: "comm", directed: true });
      // Worker trabalha em português; Lead (orquestrador) em inglês
      await s.configure({ enabled: true, userLang: "pt", provider: provider(fake.url), agentLangs: { Worker: "pt", Lead: "en" } });

      const r = await s.ui.request("agent.ask", { workspaceId: s.ws.id, target: "Worker", fromNodeId: lead.node.id, prompt: PT, timeoutMs: 1000 });
      expect(r.status).toBe("pending"); // o orquestrador não esperou: o aviso virá do daemon
      await until(() => lead.screen().includes("finished the task"), 90_000);
      const shown = lead.screen();
      expect(shown).toContain('"Worker" finished the task');
      expect(shown).toContain(EN); // o resultado do Worker (português) foi traduzido para o inglês do Lead
      expect(shown).not.toContain("terminou a tarefa"); // o aviso em português não foi usado
    });

    it("sem idiomas definidos/desligado: o aviso continua exatamente o de sempre (português)", { timeout: 120_000 }, async () => {
      const s = await setup();
      const lead = await s.addEchoAgent("Lead");
      await s.ui.request("connection.create", { workspaceId: s.ws.id, from: lead.node.id, to: s.node.id, kind: "comm", directed: true });
      const r = await s.ui.request("agent.ask", { workspaceId: s.ws.id, target: "Worker", fromNodeId: lead.node.id, prompt: PT, timeoutMs: 1000 });
      expect(r.status).toBe("pending");
      await until(() => lead.screen().includes("terminou a tarefa"), 90_000);
      expect(lead.screen()).toContain(`"Worker" terminou a tarefa`);
    });
  });

  it("pré-visualização: mostra original e traduzido sem enviar nada a terminal algum", async () => {
    const s = await setup();
    const fake = await startFake();
    await s.configure({ provider: provider(fake.url) });
    const before = s.screen();
    const p = await s.ui.request("language.preview", { text: PT, agentName: "Worker" });
    expect(p.result).toMatchObject({ translated: true, original: PT, text: EN, from: "pt", to: "en" });
    expect(s.screen()).toBe(before);
    const back = await s.ui.request("language.preview", { text: EN, direction: "inbound" });
    expect(back.result).toMatchObject({ translated: true, text: PT });
  });

  it("configurações: valores inválidos são saneados e provedor 'local' fora da máquina é desligado", async () => {
    const s = await setup();
    const r = await s.configure({
      userLang: "klingon", interfaceLang: "ja", enabled: "sim",
      provider: { kind: "lmstudio", baseUrl: "http://192.168.0.9:1234/v1", model: "m", allowExternal: true },
    });
    expect(r.settings).toMatchObject({ userLang: "pt", interfaceLang: "ja", enabled: false });
    expect((r.settings.provider as { kind: string }).kind).toBe("none");
    const again = await s.ui.request("language.settings.get", {});
    expect(again.settings).toEqual(r.settings); // persistiu
    // método e conteúdo fora do contrato são recusados
    await expect(s.ui.request("language.settings.set", { settings: {}, extra: 1 } as never)).rejects.toThrow();
  });
});
