import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createWorkspace, launch, makeUserData, removeDir, type Running } from "./helpers.js";

declare global {
  interface Window {
    CalixtoI18n: {
      getLang(): string;
      register(lang: string, map: Record<string, string>): void;
      setLang(lang: string): boolean;
    };
  }
}

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function start(userData = makeUserData(), keepData = false): Promise<Running> {
  const running = await launch(userData);
  cleanups.push(async () => {
    try {
      await running.app.close();
    } finally {
      if (!keepData) removeDir(userData);
    }
  });
  return running;
}

const openLanguage = async (running: Running) => {
  const { page } = running;
  await page.click("[data-testid=open-settings]");
  await page.waitForSelector("#settings-modal:not([hidden])");
  await page.click('.settings-tab[data-settings-tab="language"]');
  await page.waitForSelector('.settings-pane[data-settings-pane="language"]:not([hidden])');
  // o painel só fica pronto quando as configurações vieram do servidor
  await page.waitForFunction(() => (document.getElementById("lang-provider") as HTMLSelectElement | null)?.value !== "", undefined, { timeout: 10_000 });
};
const tabs = (running: Running) => running.page.locator(".settings-tab").allTextContents();

describe("idioma da interface (app real)", () => {
  it("padrão em português: a página não é alterada e a aba Idioma existe", { timeout: 60_000 }, async () => {
    const r = await start();
    await r.page.click("[data-testid=open-settings]");
    expect(await tabs(r)).toEqual(["Aparência", "Tela", "Terminal", "Notificações", "Uso dos agentes", "Skills", "Idioma", "Dados", "Atalhos"]);
    expect(await r.page.evaluate(() => document.documentElement.lang)).toBe("pt-BR");
    expect(await r.page.evaluate(() => window.CalixtoI18n.getLang())).toBe("pt");
  });

  it("troca na hora para cada um dos 8 idiomas e volta ao português sem sobrar nada", { timeout: 90_000 }, async () => {
    const r = await start();
    await openLanguage(r);
    const original = await tabs(r);
    const expected: Record<string, string> = { en: "Appearance", es: "Apariencia", fr: "Apparence", de: "Darstellung", ja: "外観", zh: "外观", it: "Aspetto" };
    for (const [lang, first] of Object.entries(expected)) {
      await r.page.selectOption("#lang-interface", lang);
      await r.page.waitForFunction((f) => document.querySelector(".settings-tab")?.textContent === f, first, { timeout: 5000 });
      expect(await r.page.evaluate(() => document.documentElement.lang)).toBe(
        { en: "en-US", es: "es-ES", fr: "fr-FR", de: "de-DE", ja: "ja-JP", zh: "zh-CN", it: "it-IT" }[lang],
      );
    }
    await r.page.selectOption("#lang-interface", "pt");
    await r.page.waitForFunction((f) => document.querySelector(".settings-tab")?.textContent === f, "Aparência", { timeout: 5000 });
    expect(await tabs(r)).toEqual(original);
  });

  it("traduz atributos (title) e a janela de presets; nomes dados pelo usuário e o terminal NÃO são tocados", { timeout: 90_000 }, async () => {
    const r = await start();
    await openLanguage(r);
    await r.page.selectOption("#lang-interface", "en");
    await r.page.waitForFunction(() => document.querySelector("[data-testid=open-settings]")?.getAttribute("title") === "Settings (Ctrl+,)", undefined, { timeout: 5000 });
    // texto montado depois da troca (JavaScript) também é traduzido pelo observador
    const translatedAfter = await r.page.evaluate(() => {
      const el = document.createElement("button");
      el.textContent = "Cancelar";
      document.body.append(el);
      return new Promise<string>((res) => setTimeout(() => res(el.textContent ?? ""), 300));
    });
    expect(translatedAfter).toBe("Cancel");
    // conteúdo marcado como do usuário nunca é traduzido
    const protectedText = await r.page.evaluate(() => {
      const el = document.createElement("span");
      el.setAttribute("data-no-i18n", "");
      el.textContent = "Cancelar";
      document.body.append(el);
      const code = document.createElement("code");
      code.textContent = "Cancelar";
      document.body.append(code);
      return new Promise<string[]>((res) => setTimeout(() => res([el.textContent ?? "", code.textContent ?? ""]), 300));
    });
    expect(protectedText).toEqual(["Cancelar", "Cancelar"]);
  });

  it("a escolha fica salva: ao reabrir o app continua no idioma escolhido", { timeout: 120_000 }, async () => {
    const userData = makeUserData();
    const first = await launch(userData);
    await first.page.click("[data-testid=open-settings]");
    await first.page.click('.settings-tab[data-settings-tab="language"]');
    await first.page.waitForSelector("#lang-interface");
    await first.page.selectOption("#lang-interface", "ja");
    await first.page.waitForFunction(() => document.querySelector(".settings-tab")?.textContent === "外観", undefined, { timeout: 5000 });
    await first.app.close();

    const second = await start(userData);
    await second.page.click("[data-testid=open-settings]");
    await second.page.waitForFunction(() => document.querySelector(".settings-tab")?.textContent === "外観", undefined, { timeout: 8000 });
    expect(await second.page.evaluate(() => window.CalixtoI18n.getLang())).toBe("ja");
  });

  it("contadores ('N nós', 'N terminais abertos'), selo da barra lateral e mensagem vazia acompanham o idioma", { timeout: 120_000 }, async () => {
    const r = await start();
    const { page } = r;
    await createWorkspace(page, "Contagens");
    const count = (id: string) => page.locator(`#${id}`).textContent();
    expect(await count("node-count")).toBe("0 nó(s)");
    expect(await count("terminal-count")).toBe("0 terminais abertos");

    await page.evaluate(() => window.CalixtoI18n.setLang("en"));
    await page.waitForFunction(() => document.querySelector("#terminal-count")?.textContent === "0 terminals open", undefined, { timeout: 5000 });
    expect(await count("node-count")).toBe("0 node(s)");

    // cria um terminal: os números mudam JÁ no idioma atual (não voltam ao português)
    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    await page.click('.quickstart-card[data-preset="claude"]');
    await page.fill("#terminal-init-cmd-input", "");
    await page.click("#terminal-modal-submit");
    await page.waitForFunction(() => document.querySelector("#terminal-count")?.textContent === "1 terminal open", undefined, { timeout: 15_000 });
    expect(await count("node-count")).toBe("1 node(s)");
    expect(await page.locator(".ws-badge").first().getAttribute("title")).toBe("1 terminal open");

    // troca com tudo aberto: os textos escritos pelo app são reescritos
    await page.evaluate(() => window.CalixtoI18n.setLang("ja"));
    await page.waitForFunction(() => document.querySelector("#terminal-count")?.textContent === "ターミナル 1 個を開いています", undefined, { timeout: 5000 });
    expect(await count("node-count")).toBe("1 個のノード");
    expect(await page.locator(".ws-badge").first().getAttribute("title")).toBe("ターミナル 1 個を開いています");

    await page.evaluate(() => window.CalixtoI18n.setLang("pt"));
    await page.waitForFunction(() => document.querySelector("#terminal-count")?.textContent === "1 terminal aberto", undefined, { timeout: 5000 });
    expect(await count("node-count")).toBe("1 nó(s)");
    expect(await page.locator(".ws-badge").first().getAttribute("title")).toBe("1 terminal aberto");
  });

  it("mensagens de status e avisos montados pelo app mudam de idioma (padrões com variáveis) e o valor não é traduzido", { timeout: 90_000 }, async () => {
    const r = await start();
    const { page } = r;
    await createWorkspace(page, "Mensagens");
    await page.evaluate(() => window.CalixtoI18n.setLang("en"));
    // pelo próprio app: alternar o modo de conexão escreve uma mensagem de status
    await page.locator("#toolbar-connect-mode").evaluate((el: HTMLElement) => el.click());
    await page.waitForFunction(() => /^Connection mode:/.test(document.querySelector("#status")?.textContent ?? ""), undefined, { timeout: 8000 });
    expect(await page.locator("#status").textContent()).toBe("Connection mode: click the source node, then the target (Esc to cancel)");
    // texto montado com valor (código de erro): o código fica como veio
    const shown = await page.evaluate(() => {
      const el = document.createElement("div");
      el.id = "probe-msg";
      el.textContent = "erro ao criar terminal (LIMIT_EXCEEDED)";
      document.body.append(el);
      return new Promise<string>((res) => setTimeout(() => res(el.textContent ?? ""), 400));
    });
    expect(shown).toBe("error creating terminal (LIMIT_EXCEEDED)");
    await page.evaluate(() => window.CalixtoI18n.setLang("ja"));
    await page.waitForFunction(() => document.getElementById("probe-msg")?.textContent === "ターミナルの作成に失敗 (LIMIT_EXCEEDED)", undefined, { timeout: 5000 });
    await page.evaluate(() => window.CalixtoI18n.setLang("pt"));
    await page.waitForFunction(() => document.getElementById("probe-msg")?.textContent === "erro ao criar terminal (LIMIT_EXCEEDED)", undefined, { timeout: 5000 });
  });

  it("textos nativos: o idioma só é aceito se for um código conhecido, e fica gravado para a próxima abertura", { timeout: 90_000 }, async () => {
    const userData = makeUserData();
    const r = await start(userData, true);
    const call = (v: unknown) => r.page.evaluate((x) => (window as any).calixto.setUiLanguage(x), v);
    expect(await call("../../etc/passwd")).toEqual({ ok: false });
    expect(await call("xx")).toEqual({ ok: false });
    expect(await call(42)).toEqual({ ok: false });
    expect(await call("ja")).toEqual({ ok: true });
    const file = join(userData, "ui-lang.txt");
    expect(readFileSync(file, "utf8")).toBe("ja");
    expect(await call("klingon")).toEqual({ ok: false });
    expect(readFileSync(file, "utf8")).toBe("ja"); // um valor inválido não sobrescreve
    // trocar o idioma pela tela também avisa o processo principal
    await r.page.evaluate(() => window.CalixtoI18n.setLang("de"));
    await expect.poll(() => readFileSync(file, "utf8"), { timeout: 8000 }).toBe("de");
  });

  it("idioma novo entra pela API sem mexer na estrutura e o que falta cai para o inglês", { timeout: 60_000 }, async () => {
    const r = await start();
    await r.page.click("[data-testid=open-settings]");
    await r.page.evaluate(() => {
      window.CalixtoI18n.register("ko", { Aparência: "모양" });
      window.CalixtoI18n.setLang("ko");
    });
    await r.page.waitForFunction(() => document.querySelector(".settings-tab")?.textContent === "모양", undefined, { timeout: 5000 });
    // "Tela" não tem tradução em coreano: aparece em inglês
    expect((await tabs(r))[1]).toBe("Canvas");
  });
});

// ---------- servidor HTTP real no papel do LM Studio ----------
async function startFake(): Promise<{ url: string; chats: string[] }> {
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
      res.end(JSON.stringify({ choices: [{ message: { content: user.replace("Corrija o erro de login e não altere o banco de dados.", "Fix the login error and do not change the database.") } }], usage: { total_tokens: 9 } }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  cleanups.push(() => new Promise<void>((r) => server.close(() => r())));
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`, chats };
}

describe("Language Engine: painel de configurações (app real + servidor local real)", () => {
  it("salva, persiste entre aberturas e sanea valores perigosos", { timeout: 120_000 }, async () => {
    const userData = makeUserData();
    const a = await launch(userData);
    await openLanguage(a);
    expect(await a.page.isChecked("#lang-enabled")).toBe(false); // desligado por padrão
    expect(await a.page.isChecked("#lang-external")).toBe(false);
    await a.page.check("#lang-optimize");
    await a.page.selectOption("#lang-user", "es");
    await a.page.fill("#lang-glossary", "Nimbus\nProjetoX");
    await a.page.press("#lang-glossary", "Tab");
    await a.page.fill("#lang-budget", "5000");
    await a.page.selectOption("#lang-budget-policy", "block");
    // LM Studio apontando para fora da máquina é desligado pelo servidor
    await a.page.selectOption("#lang-provider", "lmstudio");
    await a.page.fill("#lang-model", "qwen");
    await a.page.press("#lang-model", "Tab");
    await a.page.fill("#lang-url", "http://192.168.1.50:1234/v1");
    await a.page.press("#lang-url", "Tab");
    await a.page.waitForFunction(() => (document.getElementById("lang-provider") as HTMLSelectElement).value === "none", undefined, { timeout: 8000 });
    await a.app.close();

    const b = await start(userData);
    await openLanguage(b);
    expect(await b.page.isChecked("#lang-optimize")).toBe(true);
    expect(await b.page.inputValue("#lang-user")).toBe("es");
    expect(await b.page.inputValue("#lang-glossary")).toBe("Nimbus\nProjetoX");
    expect(await b.page.inputValue("#lang-budget")).toBe("5000");
    expect(await b.page.inputValue("#lang-budget-policy")).toBe("block");
    expect(await b.page.inputValue("#lang-provider")).toBe("none");
  });

  it("serviço externo exige confirmação: recusar mantém desligado", { timeout: 60_000 }, async () => {
    const r = await start();
    await openLanguage(r);
    r.page.once("dialog", (d) => void d.dismiss());
    await r.page.locator("#lang-external").evaluate((el: HTMLInputElement) => el.click());
    await r.page.waitForTimeout(500);
    expect(await r.page.isChecked("#lang-external")).toBe(false);
    r.page.once("dialog", (d) => void d.accept());
    await r.page.locator("#lang-external").evaluate((el: HTMLInputElement) => el.click());
    await r.page.waitForFunction(() => (document.getElementById("lang-external") as HTMLInputElement).checked, undefined, { timeout: 5000 });
  });

  it("idioma por agente: adiciona, lista (nome nunca traduzido) e remove", { timeout: 60_000 }, async () => {
    const r = await start();
    await openLanguage(r);
    await r.page.fill("#lang-agent-name", "Cancelar");
    await r.page.selectOption("#lang-agent-lang", "es");
    await r.page.click("#lang-agent-add");
    await r.page.waitForSelector(".lang-agent-row");
    expect(await r.page.locator(".lang-agent-name").textContent()).toBe("Cancelar");
    expect(await r.page.locator(".lang-agent-value").textContent()).toBe("Español");
    await r.page.locator(".lang-agent-row .lang-remove").click();
    await r.page.waitForFunction(() => document.querySelectorAll(".lang-agent-row").length === 0, undefined, { timeout: 5000 });
  });

  it("testar a tradução: usa o servidor local de verdade e mostra original, traduzido, tokens e métricas", { timeout: 120_000 }, async () => {
    const fake = await startFake();
    const r = await start();
    await openLanguage(r);
    await r.page.selectOption("#lang-provider", "openai-compatible");
    await r.page.fill("#lang-url", fake.url);
    await r.page.press("#lang-url", "Tab");
    await r.page.fill("#lang-model", "qwen");
    await r.page.press("#lang-model", "Tab");
    await r.page.waitForFunction(() => (document.getElementById("lang-provider") as HTMLSelectElement).value === "openai-compatible", undefined, { timeout: 8000 });

    await r.page.fill("#lang-test-text", "Corrija o erro de login e não altere o banco de dados.");
    await r.page.click("#lang-test-run");
    await r.page.waitForFunction(() => (document.getElementById("lang-test-out")?.textContent ?? "").length > 0, undefined, { timeout: 20_000 });
    expect(await r.page.locator("#lang-test-orig").textContent()).toBe("Corrija o erro de login e não altere o banco de dados.");
    expect(await r.page.locator("#lang-test-out").textContent()).toBe("Fix the login error and do not change the database.");
    const status = (await r.page.locator("#lang-test-status").textContent()) ?? "";
    expect(status).toMatch(/PT → EN/);
    expect(status).toMatch(/provedor: api/);
    expect(status).toMatch(/tokens \d+ → \d+/);
    // sem tokenizador do modelo a contagem é estimativa: nunca aparece "% de economia"
    expect(status).toMatch(/estimado/);
    expect(status).not.toMatch(/\d\s?%/);
    expect(fake.chats.length).toBe(1);

    // texto técnico não chega ao servidor
    await r.page.fill("#lang-test-text", "Por favor, corrija o erro de login em `src/auth.ts` e não altere o banco de dados antes de me avisar.");
    await r.page.click("#lang-test-run");
    await r.page.waitForFunction(() => (document.getElementById("lang-test-status")?.textContent ?? "").includes("ms"), undefined, { timeout: 20_000 });
    expect(fake.chats.join("\n")).not.toContain("auth.ts");

    // métricas atualizadas
    await r.page.waitForSelector("#lang-metrics .lang-metric");
    const metrics = (await r.page.locator("#lang-metrics").textContent()) ?? "";
    expect(metrics).toMatch(/Traduções/);
    expect(metrics).toMatch(/Economia medida/);
    expect(metrics).toMatch(/n\/d \(sem tokenizador do modelo\)/);
    expect(metrics).not.toMatch(/Economia estimada/);
  });

  it("sem provedor, o teste usa só a tabela de frases e mostra o motivo de não traduzir", { timeout: 60_000 }, async () => {
    const r = await start();
    await openLanguage(r);
    await r.page.fill("#lang-test-text", "sim");
    await r.page.click("#lang-test-run");
    await r.page.waitForFunction(() => (document.getElementById("lang-test-out")?.textContent ?? "").length > 0, undefined, { timeout: 15_000 });
    expect(await r.page.locator("#lang-test-out").textContent()).toBe("yes");
    expect(await r.page.locator("#lang-test-status").textContent()).toMatch(/phrase-table/);
    await r.page.fill("#lang-test-text", "Faça uma refatoração completa do módulo de pagamentos agora.");
    await r.page.click("#lang-test-run");
    await r.page.waitForFunction(() => /sem tradução/.test(document.getElementById("lang-test-status")?.textContent ?? ""), undefined, { timeout: 15_000 });
  });
});

describe("Language Engine: indicador por agente, showOriginal e verifyTranslation (app real)", () => {
  it("verifyTranslation: o controle salva, persiste e valor inválido é ignorado", { timeout: 120_000 }, async () => {
    const userData = makeUserData();
    const a = await launch(userData);
    await openLanguage(a);
    expect(await a.page.inputValue("#lang-verify")).toBe("suspicious"); // padrão
    await a.page.selectOption("#lang-verify", "always");
    await a.page.waitForTimeout(600);
    await a.app.close();
    const b = await start(userData);
    await openLanguage(b);
    expect(await b.page.inputValue("#lang-verify")).toBe("always");
    // o servidor saneia: um valor desconhecido nunca é aceito (o valor atual é mantido)
    const set = await b.page.evaluate(() => (window as any).calixto.invoke("language.settings.set", { settings: { verifyTranslation: "banana" } }));
    const got = await b.page.evaluate(() => (window as any).calixto.invoke("language.settings.get", {}));
    expect((set as { ok: boolean }).ok).toBe(true);
    expect(((got as any).result.settings as { verifyTranslation: string }).verifyTranslation).toBe("always");
  });

  it("indicador de idioma: só aparece com a tradução ligada, mostra o código do agente e acompanha a configuração", { timeout: 150_000 }, async () => {
    const r = await start();
    const { page } = r;
    await createWorkspace(page, "Selos");
    const makeAgent = async (name: string) => {
      await page.locator("#viewport").click({ button: "right", position: { x: 300, y: 250 } });
      await page.locator("#context-menu .ctx-item", { hasText: "Adicionar" }).first().hover();
      await page.locator("#context-menu .ctx-submenu .ctx-item", { hasText: "Agente…" }).click();
      await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
      await page.click("#role-new");
      await page.fill("#role-new-name", "Auditor");
      await page.fill("#role-new-prompt", "Revise o codigo.");
      await page.click("#role-new-save");
      await page.click('.nt-tab[data-nt-tab="details"]');
      await page.fill("#terminal-name-input", name);
      await page.fill("#terminal-init-cmd-input", "");
      await page.click("#terminal-modal-submit");
      await page.waitForSelector(`.canvas-card[data-kind="agent"]:has(.node-title:text-is("${name}"))`, { timeout: 15_000 });
    };
    await makeAgent("Dev1");
    const chip = () => page.locator('.canvas-card[data-kind="agent"] .node-title-group .lang-chip');
    expect(await chip().count()).toBe(0); // tradução desligada: nenhum selo

    await openLanguage(r);
    await page.check("#lang-enabled");
    await page.selectOption("#lang-agent-default", "ja");
    await page.fill("#lang-agent-name", "Dev1");
    await page.selectOption("#lang-agent-lang", "es");
    await page.click("#lang-agent-add");
    await page.waitForSelector(".lang-agent-row");
    await page.click("#settings-close");
    await page.waitForFunction(() => document.querySelectorAll(".lang-chip").length > 0, undefined, { timeout: 8000 });
    expect(await chip().first().textContent()).toBe("ES"); // o idioma escolhido para ESTE agente vence o padrão

    // remove a regra do agente: volta ao padrão (JA)
    await openLanguage(r);
    await page.locator(".lang-agent-row .lang-remove").click();
    await page.click("#settings-close");
    await page.waitForFunction(() => document.querySelector(".lang-chip")?.textContent === "JA", undefined, { timeout: 8000 });

    // agente configurado como "original": selo neutro "—"
    await openLanguage(r);
    await page.fill("#lang-agent-name", "Dev1");
    await page.selectOption("#lang-agent-lang", "original");
    await page.click("#lang-agent-add");
    await page.waitForSelector(".lang-agent-row");
    await page.click("#settings-close");
    await page.waitForFunction(() => document.querySelector(".lang-chip")?.textContent === "—", undefined, { timeout: 8000 });
    expect(await chip().first().getAttribute("class")).toContain("lang-chip-off");

    // desliga a tradução: o selo some
    await openLanguage(r);
    await page.uncheck("#lang-enabled");
    await page.click("#settings-close");
    await page.waitForFunction(() => document.querySelectorAll(".lang-chip").length === 0, undefined, { timeout: 8000 });
  });

  it("data e hora da mensagem seguem a região do idioma escolhido e acompanham a troca", { timeout: 120_000 }, async () => {
    const r = await start();
    const { page } = r;
    await createWorkspace(page, "Datas");
    await page.locator("#viewport").click({ button: "right", position: { x: 300, y: 250 } });
    await page.locator("#context-menu .ctx-item", { hasText: "Adicionar" }).first().hover();
    await page.locator("#context-menu .ctx-submenu .ctx-item", { hasText: "Agente…" }).click();
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    await page.click("#role-new");
    await page.fill("#role-new-name", "Auditor");
    await page.fill("#role-new-prompt", "Revise o codigo.");
    await page.click("#role-new-save");
    await page.click('.nt-tab[data-nt-tab="details"]');
    await page.fill("#terminal-name-input", "Conversa");
    await page.click('.nt-tab[data-nt-tab="look"]');
    await page.click('#look-seg [data-look="chat"]');
    await page.check("#chat-start");
    await page.click("#terminal-modal-submit");
    await page.waitForSelector(".canvas-card.chat-mode", { timeout: 15_000 });
    const card = page.locator(".canvas-card.chat-mode");
    await card.locator(".chat-input").fill("echo OI");
    await card.locator(".chat-input").press("Enter");
    await page.waitForSelector(".chat-bubble.chat-user[data-ts]", { timeout: 15_000 });
    const title = () => page.locator(".chat-bubble.chat-user[data-ts]").first().getAttribute("title");
    expect(await title()).toMatch(/^\d{2}\/\d{2}\/\d{4}[, ]+\d{2}:\d{2}$/); // pt-BR: dia/mês/ano, 24 h
    await page.evaluate(() => window.CalixtoI18n.setLang("en"));
    await page.waitForFunction(() => /\s(AM|PM)$/.test(document.querySelector(".chat-bubble.chat-user[data-ts]")?.getAttribute("title") ?? ""), undefined, { timeout: 5000 });
    expect(await title()).toMatch(/^\d{1,2}\/\d{1,2}\/\d{2}, \d{1,2}:\d{2}\s?(AM|PM)$/); // en-US: mês/dia/ano, 12 h
    await page.evaluate(() => window.CalixtoI18n.setLang("ja"));
    await page.waitForFunction(() => /^\d{4}\/\d{1,2}\/\d{1,2} \d{1,2}:\d{2}$/.test(document.querySelector(".chat-bubble.chat-user[data-ts]")?.getAttribute("title") ?? ""), undefined, { timeout: 5000 });
    await page.evaluate(() => window.CalixtoI18n.setLang("de"));
    await page.waitForFunction(() => /^\d{2}\.\d{2}\.\d{2}, \d{2}:\d{2}$/.test(document.querySelector(".chat-bubble.chat-user[data-ts]")?.getAttribute("title") ?? ""), undefined, { timeout: 5000 });
  });

  it("showOriginal: o botão alterna a bolha entre as duas versões e os rótulos acompanham o idioma", { timeout: 90_000 }, async () => {
    const r = await start();
    const { page } = r;
    await createWorkspace(page, "Original");
    const out = (await page.evaluate(`(async () => {
      const { addOriginalToggle } = await import("./original-toggle.js");
      const b = document.createElement("div");
      b.className = "chat-bubble";
      document.body.append(b);
      const tr = (s) => window.CalixtoI18n.t(s);
      addOriginalToggle(b, { labelA: "ver original", labelB: "ver tradução", textA: "Fix the bug", textB: "Corrija o erro" }, tr);
      const btn = b.querySelector("button");
      const shot = () => ({ text: b.querySelector(".chat-bubble-text").textContent, label: btn.textContent, showing: b.classList.contains("chat-showing-original") });
      const first = shot();
      btn.click();
      const second = shot();
      btn.click();
      const third = shot();
      return { first, second, third };
    })()`)) as { first: unknown; second: unknown; third: unknown };
    expect(out.first).toEqual({ text: "Fix the bug", label: "ver original", showing: false });
    expect(out.second).toEqual({ text: "Corrija o erro", label: "ver tradução", showing: true });
    expect(out.third).toEqual(out.first);
    // o texto das duas versões é preservado byte a byte (nada é traduzido por cima)
    await page.evaluate(() => (window as any).CalixtoI18n.setLang("en"));
    const label = await page.evaluate(`(async () => {
      const { addOriginalToggle } = await import("./original-toggle.js");
      const b = document.createElement("div");
      document.body.append(b);
      addOriginalToggle(b, { labelA: "ver original", labelB: "ver tradução", textA: "ver original", textB: "x" }, (s) => window.CalixtoI18n.t(s));
      return b.querySelector("button").textContent;
    })()`);
    expect(label).toBe("show original");
  });
});
