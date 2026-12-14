/**
 * Teste do INSTALADOR real (Calixto-AI-Setup.exe), isolado do perfil do usuário.
 * Só roda com CALIXTO_INSTALLER_TEST=1 e depois de `pnpm package:win` (usa dist/).
 *
 * Isolamento: o instalador recebe CALIXTO_INSTALL_DIR / CALIXTO_SHORTCUT_DIR / CALIXTO_NO_LAUNCH (pasta e atalhos
 * temporários); os apps abertos recebem APPDATA, LOCALAPPDATA e USERPROFILE temporários e --user-data-dir próprio.
 * A "instalação existente" do teste de atualização é uma CÓPIA da instalação atual do usuário.
 * Antes e depois, confere que a instalação real e os atalhos reais não mudaram.
 */
import { execFile } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { DatabaseSync } from "node:sqlite";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { _electron as electron, type ElectronApplication, type Page } from "playwright-core";

const run = promisify(execFile);
const DIST = resolve(fileURLToPath(new URL("../../../dist", import.meta.url)));
const BUILD = JSON.parse(existsSync(join(DIST, "Calixto-win32-x64", "resources", "app", "BUILD-INFO.json")) ? readFileSync(join(DIST, "Calixto-win32-x64", "resources", "app", "BUILD-INFO.json"), "utf8") : "{}") as { version?: string };
const SETUP = join(DIST, `Calixto-AI-Setup-${BUILD.version}.exe`);
const REAL_INSTALL = join(process.env.LOCALAPPDATA ?? "", "Programs", "Calixto AI");
const enabled = process.platform === "win32" && process.env.CALIXTO_INSTALLER_TEST === "1" && Boolean(BUILD.version) && existsSync(SETUP);

const root = mkdtempSync(join(tmpdir(), "calixto-installer-"));
afterAll(() => {
  try {
    rmSync(root, { recursive: true, force: true });
  } catch {
    // arquivos ainda em uso: o sistema limpa a pasta temporária depois
  }
});

type Reply = { ok: true; result: any } | { ok: false; error: { code: string; message: string } };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ps = async (script: string) => (await run("powershell.exe", ["-NoProfile", "-Command", script], { timeout: 60_000 })).stdout.trim();

/** Estado que NÃO pode mudar: a instalação real do usuário e os atalhos reais. */
async function realSnapshot(): Promise<string> {
  return ps(
    `$p='${REAL_INSTALL}'; $e=Get-Item (Join-Path $p 'Calixto.exe') -EA SilentlyContinue; ` +
      `$d=[Environment]::GetFolderPath('Desktop'); $m=[Environment]::GetFolderPath('Programs'); ` +
      `$l1=Get-Item (Join-Path $d 'Calixto AI.lnk') -EA SilentlyContinue; $l2=Get-Item (Join-Path $m 'Calixto AI.lnk') -EA SilentlyContinue; ` +
      `"exe=$($e.Length)/$($e.LastWriteTimeUtc.Ticks) desk=$($l1.LastWriteTimeUtc.Ticks) menu=$($l2.LastWriteTimeUtc.Ticks)"`,
  );
}

async function install(dir: string, shortcuts: string, setup: string = SETUP): Promise<{ ms: number }> {
  const t0 = Date.now();
  await run(setup, [], {
    env: { ...process.env, CALIXTO_INSTALL_DIR: dir, CALIXTO_SHORTCUT_DIR: shortcuts, CALIXTO_NO_LAUNCH: "1" },
    timeout: 300_000,
  });
  // o IExpress pode devolver antes de o script terminar: espera o arquivo de identificação do build
  const end = Date.now() + 120_000;
  while (!existsSync(join(dir, "resources", "app", "BUILD-INFO.json")) && Date.now() < end) await sleep(500);
  return { ms: Date.now() - t0 };
}

const sandboxEnv = (name: string) => {
  const base = join(root, name);
  for (const d of ["appdata", "local", "home"]) mkdirSync(join(base, d), { recursive: true });
  return { APPDATA: join(base, "appdata"), LOCALAPPDATA: join(base, "local"), USERPROFILE: join(base, "home"), HOME: join(base, "home") };
};

// todo app aberto por um teste é fechado no fim dele, mesmo quando uma asserção falha no meio
const openApps: ElectronApplication[] = [];
afterEach(async () => {
  for (const a of openApps.splice(0)) await closeApp(a);
});

async function launch(installDir: string, userData: string, sandbox: Record<string, string>) {
  const app = await electron.launch({
    executablePath: join(installDir, "Calixto.exe"),
    args: [join(installDir, "resources", "app"), `--user-data-dir=${userData}`],
    env: { ...process.env, ...sandbox, CALIXTO_E2E: "1", CALIXTO_USAGE_WINDOWS_PROFILES: "0" },
    timeout: 60_000,
  });
  openApps.push(app);
  const page = await app.firstWindow();
  await page.waitForSelector("body[data-ready=true]", { state: "attached", timeout: 60_000 });
  return { app, page };
}

const invoke = async (page: Page, method: string, params: unknown = {}) => {
  const r = (await page.evaluate(([m, p]) => (window as any).calixto.invoke(m, p) as Promise<Reply>, [method, params] as const)) as Reply;
  if (!r.ok) throw new Error(`${method}: ${r.error.code} ${r.error.message}`);
  return r.result;
};

const tabs = (page: Page) => page.locator(".settings-tab").allTextContents();
const closeApp = async (app: ElectronApplication) => {
  try {
    await app.close();
  } catch {
    // já fechado
  }
  await sleep(800);
};

function dbOf(userData: string): string {
  const found = (function walk(d: string): string[] {
    return readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === "Cache" || e.name === "GPUCache" ? [] : walk(join(d, e.name))) : e.name.endsWith(".db") ? [join(d, e.name)] : []));
  })(userData);
  expect(found.length, "banco de dados do app não encontrado").toBeGreaterThan(0);
  return found[0]!;
}
const schemaVersion = (file: string) => {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
  } finally {
    db.close();
  }
};

describe.skipIf(!enabled)("instalador real (Calixto-AI-Setup.exe) isolado do perfil do usuário", () => {
  const cleanDir = join(root, "clean", "Calixto AI");
  const cleanShortcuts = join(root, "clean", "shortcuts");
  const updDir = join(root, "update", "Calixto AI");
  const updShortcuts = join(root, "update", "shortcuts");
  let realBefore = "";

  it("instalação LIMPA: instala, identifica a versão, inclui packages/language e não toca no que é do usuário", { timeout: 420_000 }, async () => {
    realBefore = await realSnapshot();
    expect(existsSync(cleanDir)).toBe(false);
    const { ms } = await install(cleanDir, cleanShortcuts);
    process.stdout.write(`\n[instalacao limpa] ${(ms / 1000).toFixed(0)}s\n`);

    expect(existsSync(join(cleanDir, "Calixto.exe"))).toBe(true);
    const info = JSON.parse(readFileSync(join(cleanDir, "resources", "app", "BUILD-INFO.json"), "utf8"));
    expect(info.version).toBe(BUILD.version);
    expect(info.channel).toBe("dev");
    expect(info.version).toBe("0.1.0"); // só a versão do programa
    expect(info.buildId).toMatch(/^0\.1\.0-dev\.\d{8}\.[0-9a-f]{9}$/); // o build exato, sem ".dirty": veio de um commit limpo
    const pkg = JSON.parse(readFileSync(join(cleanDir, "resources", "app", "package.json"), "utf8"));
    expect(pkg.version).toBe(BUILD.version);

    // packages/language INSTALADO (código e interface)
    const lang = join(cleanDir, "resources", "app", "node_modules", "@calixto", "language", "src");
    for (const f of ["index.js", "engine.js", "protect.js", "detector.js", "settings.js", join("providers", "openai-compatible.js"), join("providers", "phrase-table.js")]) {
      expect(existsSync(join(lang, f)), `faltando ${f}`).toBe(true);
    }
    const renderer = join(cleanDir, "resources", "app", "apps", "desktop", "renderer");
    expect(existsSync(join(renderer, "i18n.js"))).toBe(true);
    expect(existsSync(join(renderer, "locales.js"))).toBe(true);

    // propriedades do arquivo mostram a versão legível
    const pv = await ps(`(Get-Item '${join(cleanDir, "Calixto.exe")}').VersionInfo.ProductVersion`);
    expect(pv).toBe(BUILD.version);

    // atalhos foram para a pasta de teste e apontam para a instalação de teste
    const target = await ps(`(New-Object -ComObject WScript.Shell).CreateShortcut('${join(cleanShortcuts, "Desktop", "Calixto AI.lnk")}').TargetPath`);
    expect(target).toBe(join(cleanDir, "Calixto.exe"));
    expect(existsSync(join(cleanShortcuts, "StartMenu", "Calixto AI.lnk"))).toBe(true);

    // nada do usuário mudou
    expect(await realSnapshot()).toBe(realBefore);
  });

  it("app da instalação limpa: versão, português/inglês/japonês, idioma salvo e configurações salvas após reiniciar", { timeout: 420_000 }, async () => {
    const sandbox = sandboxEnv("clean-run");
    const userData = join(root, "clean-run", "userdata");
    mkdirSync(userData, { recursive: true });

    const first = await launch(cleanDir, userData, sandbox);
    expect(await first.app.evaluate(({ app }) => app.getVersion())).toBe(BUILD.version);
    expect(await first.page.title()).toBe("Calixto AI");

    // português (padrão)
    await first.page.click("[data-testid=open-settings]");
    await first.page.waitForSelector("#settings-modal:not([hidden])");
    expect(await tabs(first.page)).toEqual(["Aparência", "Tela", "Terminal", "Notificações", "Uso dos agentes", "Skills", "Idioma", "Dados", "Atalhos"]);
    expect(await first.page.evaluate(() => document.documentElement.lang)).toBe("pt-BR");
    expect(await first.page.locator("#terminal-count").textContent()).toBe("0 terminais abertos");

    // inglês e japonês no app empacotado
    await first.page.click('.settings-tab[data-settings-tab="language"]');
    await first.page.waitForSelector("#lang-interface");
    await first.page.selectOption("#lang-interface", "en");
    await first.page.waitForFunction(() => document.querySelector(".settings-tab")?.textContent === "Appearance", undefined, { timeout: 8000 });
    expect(await tabs(first.page)).toEqual(["Appearance", "Canvas", "Terminal", "Notifications", "Agent usage", "Skills", "Language", "Data", "Shortcuts"]);
    expect(await first.page.locator("#terminal-count").textContent()).toBe("0 terminals open");
    await first.page.selectOption("#lang-interface", "ja");
    await first.page.waitForFunction(() => document.querySelector(".settings-tab")?.textContent === "外観", undefined, { timeout: 8000 });
    expect(await tabs(first.page)).toEqual(["外観", "キャンバス", "Terminal", "通知", "エージェントの使用量", "スキル", "言語", "データ", "ショートカット"]);
    expect(await first.page.locator("#terminal-count").textContent()).toBe("ターミナル 0 個を開いています");

    // o daemon empacotado roda o Language Engine (tabela de frases, sem rede)
    const prev = await invoke(first.page, "language.preview", { text: "sim" });
    expect(prev.result).toMatchObject({ translated: true, text: "yes", providerId: "phrase-table" });

    // configurações: idioma do usuário, glossário, orçamento e idioma por agente
    await invoke(first.page, "language.settings.set", {
      settings: { userLang: "es", optimize: true, glossary: ["Nimbus"], agentLangs: { Worker: "fr" }, tokenBudget: { perAgent: 5000, policy: "block" } },
    });
    const savedBefore = (await invoke(first.page, "language.settings.get")).settings;
    // interfaceLang já é "ja": trocar o idioma na tela grava a escolha também no servidor
    expect(savedBefore).toMatchObject({ userLang: "es", optimize: true, glossary: ["Nimbus"], agentLangs: { Worker: "fr" }, interfaceLang: "ja" });
    await closeApp(first.app);

    // reinicia com os MESMOS dados
    const second = await launch(cleanDir, userData, sandbox);
    await second.page.click("[data-testid=open-settings]");
    await second.page.waitForFunction(() => document.querySelector(".settings-tab")?.textContent === "外観", undefined, { timeout: 10_000 }); // idioma da interface continua japonês
    const savedAfter = (await invoke(second.page, "language.settings.get")).settings;
    expect(savedAfter).toEqual(savedBefore);
    expect(await second.page.evaluate(() => window.localStorage.getItem("calixto_ui_lang"))).toBe("ja");
    await closeApp(second.app);

    // o banco chegou ao esquema atual
    expect(schemaVersion(dbOf(userData))).toBeGreaterThanOrEqual(9);
  });

  it("ATUALIZAÇÃO sobre uma instalação existente (cópia da instalação atual do usuário): dados e migração preservados", { timeout: 540_000 }, async () => {
    expect(existsSync(join(REAL_INSTALL, "Calixto.exe")), "instalação atual do usuário não encontrada").toBe(true);
    mkdirSync(join(root, "update"), { recursive: true });
    cpSync(REAL_INSTALL, updDir, { recursive: true });

    // A instalação atual do usuário pode ser (a) a antiga, sem BUILD-INFO nem o pacote de idiomas, ou (b) um build de
    // desenvolvimento anterior (se o usuário já instalou um). Nos dois casos é uma atualização válida; só as verificações
    // de "versão antiga" mudam.
    const oldIsDev = existsSync(join(updDir, "resources", "app", "BUILD-INFO.json"));
    if (!oldIsDev) expect(existsSync(join(updDir, "resources", "app", "node_modules", "@calixto", "language"))).toBe(false);
    const oldVersion = await ps(`(Get-Item '${join(updDir, "Calixto.exe")}').VersionInfo.ProductVersion`);
    process.stdout.write(`\n[versao antiga] ${oldVersion} (${oldIsDev ? "build de desenvolvimento" : "instalação antiga, sem BUILD-INFO"})\n`);
    expect(oldVersion).not.toBe(BUILD.version);

    // cria dados com a versão antiga
    const sandbox = sandboxEnv("update-run");
    const userData = join(root, "update-run", "userdata");
    mkdirSync(userData, { recursive: true });
    const old = await launch(updDir, userData, sandbox);
    const ws = await invoke(old.page, "workspace.create", { name: "Dados da versão antiga" });
    await invoke(old.page, "node.add", { workspaceId: ws.id, kind: "note", x: 10, y: 10, w: 240, h: 160, payload: { title: "Nota antiga", text: "sobrevive à atualização" } });
    await closeApp(old.app);
    const oldSchema = schemaVersion(dbOf(userData));
    process.stdout.write(`[esquema do banco antes] ${oldSchema}\n`);
    if (!oldIsDev) expect(oldSchema).toBeLessThan(9); // só a instalação antiga tem banco anterior à migração 9

    // ATUALIZA por cima (mesma pasta)
    const { ms } = await install(updDir, updShortcuts);
    process.stdout.write(`[atualizacao] ${(ms / 1000).toFixed(0)}s\n`);
    const info = JSON.parse(readFileSync(join(updDir, "resources", "app", "BUILD-INFO.json"), "utf8"));
    expect(info.version).toBe(BUILD.version);
    expect(existsSync(join(updDir, "resources", "app", "node_modules", "@calixto", "language", "src", "engine.js"))).toBe(true);
    expect(await ps(`(Get-Item '${join(updDir, "Calixto.exe")}').VersionInfo.ProductVersion`)).toBe(BUILD.version);

    // abre a versão nova com os MESMOS dados
    const upd = await launch(updDir, userData, sandbox);
    expect(await upd.app.evaluate(({ app }) => app.getVersion())).toBe(BUILD.version);
    const list = (await invoke(upd.page, "workspace.list")) as Array<{ id: string; name: string }>;
    expect(list.map((w) => w.name)).toContain("Dados da versão antiga");
    const nodes = (await invoke(upd.page, "node.list", { workspaceId: ws.id })) as Array<{ payload: any }>;
    expect(nodes.some((n) => n.payload?.title === "Nota antiga")).toBe(true);
    // o Language Engine funciona logo após atualizar
    expect((await invoke(upd.page, "language.settings.get")).settings).toMatchObject({ enabled: false, optimize: false });
    expect((await invoke(upd.page, "language.preview", { text: "continue" })).result).toMatchObject({ translated: true });
    await closeApp(upd.app);
    const newSchema = schemaVersion(dbOf(userData));
    process.stdout.write(`[esquema do banco depois] ${newSchema}\n`);
    expect(newSchema).toBeGreaterThanOrEqual(9);

    // a instalação real e os atalhos reais continuam exatamente como estavam
    expect(await realSnapshot()).toBe(realBefore);
    // nenhum processo ficou preso nas pastas de teste
    const left = await ps(`(Get-Process -Name Calixto -EA SilentlyContinue | Where-Object { $_.Path -like '${root}*' } | Measure-Object).Count`);
    expect(left).toBe("0");
  });

  // Instalador ANTERIOR de verdade (CALIXTO_PREV_INSTALLER=<caminho do Setup.exe da versão anterior>): instala limpo, cria dados e
  // configurações com ele, atualiza por cima com o instalador atual e confere que nada se perdeu.
  const PREV = process.env.CALIXTO_PREV_INSTALLER ?? "";
  it.skipIf(!PREV || !existsSync(PREV))("ATUALIZAÇÃO sobre o INSTALADOR ANTERIOR (instalado limpo por ele): dados e configurações preservados", { timeout: 540_000 }, async () => {
    const dir = join(root, "prev", "Calixto AI");
    const shortcuts = join(root, "prev", "shortcuts");
    const before = await realSnapshot();
    await install(dir, shortcuts, PREV);
    const oldInfo = JSON.parse(readFileSync(join(dir, "resources", "app", "BUILD-INFO.json"), "utf8"));
    process.stdout.write(`\n[instalador anterior] ${oldInfo.version}\n`);
    expect(oldInfo.version).not.toBe(BUILD.version);
    expect(existsSync(join(dir, "resources", "app", "apps", "desktop", "renderer", "original-toggle.js"))).toBe(false); // a versão anterior não tinha

    const sandbox = sandboxEnv("prev-run");
    const userData = join(root, "prev-run", "userdata");
    mkdirSync(userData, { recursive: true });
    const old = await launch(dir, userData, sandbox);
    const ws = await invoke(old.page, "workspace.create", { name: "Projeto da versão anterior" });
    await invoke(old.page, "node.add", { workspaceId: ws.id, kind: "note", x: 10, y: 10, w: 240, h: 160, payload: { title: "Nota do instalador anterior", text: "sobrevive" } });
    await invoke(old.page, "language.settings.set", { settings: { userLang: "es", glossary: ["Nimbus"], agentLangs: { Worker: "fr" } } });
    const savedOld = (await invoke(old.page, "language.settings.get")).settings;
    await closeApp(old.app);

    await install(dir, shortcuts); // atualiza por cima, mesma pasta
    const info = JSON.parse(readFileSync(join(dir, "resources", "app", "BUILD-INFO.json"), "utf8"));
    expect(info.version).toBe(BUILD.version);
    for (const f of ["original-toggle.js", "locales-messages.js", "format.js"]) {
      expect(existsSync(join(dir, "resources", "app", "apps", "desktop", "renderer", f)), `faltando ${f} depois de atualizar`).toBe(true);
    }
    const upd = await launch(dir, userData, sandbox);
    expect(await upd.app.evaluate(({ app }) => app.getVersion())).toBe(BUILD.version);
    expect(((await invoke(upd.page, "workspace.list")) as Array<{ name: string }>).map((w) => w.name)).toContain("Projeto da versão anterior");
    const nodes = (await invoke(upd.page, "node.list", { workspaceId: ws.id })) as Array<{ payload: any }>;
    expect(nodes.some((n) => n.payload?.title === "Nota do instalador anterior")).toBe(true);
    // configurações do Language Engine feitas na versão anterior continuam iguais
    const savedNew = (await invoke(upd.page, "language.settings.get")).settings;
    expect(savedNew).toMatchObject({ userLang: "es", glossary: ["Nimbus"], agentLangs: { Worker: "fr" } });
    expect(savedNew.userLang).toBe(savedOld.userLang);
    await closeApp(upd.app);
    expect(schemaVersion(dbOf(userData))).toBeGreaterThanOrEqual(9);
    expect(await realSnapshot()).toBe(before);
  });

  it("pacote instalado: módulos novos carregam, formatos regionais, Configurações largas e Language Engine respondendo", { timeout: 300_000 }, async () => {
    expect(existsSync(join(cleanDir, "Calixto.exe")), "depende da instalação limpa do 1º teste").toBe(true);
    const sandbox = sandboxEnv("pkg-run");
    const userData = join(root, "pkg-run", "userdata");
    mkdirSync(userData, { recursive: true });
    const { app, page } = await launch(cleanDir, userData, sandbox);
    // módulos ES do pacote carregam no app instalado (arquivo ausente ou excluído pelo filtro daria erro aqui)
    const mods = (await page.evaluate(`(async () => {
      const t = await import("./original-toggle.js");
      const f = await import("./format.js");
      return { toggle: typeof t.addOriginalToggle, date: f.formatDateTime("ja-JP", Date.UTC(2026, 10, 18, 14, 5), "UTC"), num: f.formatNumber("de-DE", 1234.5), rel: f.formatRelative("en-US", 0, 5 * 60000) };
    })()`)) as { toggle: string; date: string; num: string; rel: string };
    expect(mods).toEqual({ toggle: "function", date: "2026/11/18 14:05", num: "1.234,5", rel: "5 min. ago" });
    // Configurações: o modal usa a largura nova (antes travava em 760 px)
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(1280, 800));
    await page.waitForFunction(() => window.innerWidth >= 1270, undefined, { timeout: 5000 });
    await page.click("[data-testid=open-settings]");
    await page.waitForSelector("#settings-modal:not([hidden])");
    const w = await page.locator(".settings-card").evaluate((el) => el.getBoundingClientRect().width);
    expect(w).toBeGreaterThanOrEqual(900);
    expect(w).toBeLessThanOrEqual(1100);
    // todas as abas continuam lá e abrem
    expect((await tabs(page)).length).toBe(9);
    for (const tab of await page.locator(".settings-tab").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.settingsTab ?? ""))) {
      await page.click(`.settings-tab[data-settings-tab="${tab}"]`);
      await page.waitForSelector(`.settings-pane[data-settings-pane="${tab}"]:not([hidden])`);
    }
    // Language Engine do daemon empacotado (tabela de frases, sem rede): traduz, mede e não mostra % sem tokenizador
    const prev = await invoke(page, "language.preview", { text: "sim" });
    expect(prev.result).toMatchObject({ translated: true, text: "yes", providerId: "phrase-table" });
    expect(prev.result.tokens.reliable).toBe(false);
    expect(prev.result.tokens.deltaPercent).toBeNull();
    await closeApp(app);
  });
});
