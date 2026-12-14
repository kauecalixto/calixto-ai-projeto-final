import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, systemPreferences } from "electron";
import { startDaemon, type DaemonHandle } from "./daemon.ts";
import { migrateLegacyData } from "./legacy-data.ts";
import { forward } from "./rpc.ts";
import { PortalManager } from "./portal.ts";
import { detectNativeLang, isNativeLang, nt, type NativeLang } from "./native-i18n.ts";
import { APP_ORIGIN, APP_SCHEME, createAppProtocolHandler, hardenSession, isTrustedSender, isTrustedUrl } from "./security.ts";

const here = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
const RENDERER_ROOT = here("../renderer");
const PRELOAD = here("./preload.cjs");
const AGENTS_ENTRY = here("../../../packages/agents/src/main.ts");
const APP_ICON = here("../assets/icon.png");

// Identidade própria no Windows (agrupa na barra de tarefas com o ícone do Calixto, não com o do Electron).
app.setAppUserModelId("ai.calixto.app");

// O Chromium se anuncia como "Electron/x" e com o nome do pacote no User-Agent; sites abertos nos portais veriam isso.
app.userAgentFallback = app.userAgentFallback.replace(/\sElectron\/\S+/, "").replace(/\scalixto-ai\/\S+/, "");

// Must run before the app is ready. `standard` + `secure` are what let ES modules load from our scheme.
protocol.registerSchemesAsPrivileged([{ scheme: APP_SCHEME, privileges: { standard: true, secure: true } }]);

// Modo instalador (`Calixto.exe --installer --payload <pasta>`): o Setup.exe abre o assistente gráfico usando este mesmo executável.
// Ele NÃO toca no perfil do usuário: o Chromium grava seus dados numa pasta temporária ao lado do payload (apagada com ele).
const INSTALLER_MODE = process.argv.includes("--installer");
if (INSTALLER_MODE) {
  const i = process.argv.indexOf("--payload");
  const payload = i >= 0 ? process.argv[i + 1] : undefined;
  if (payload) app.setPath("userData", join(payload, ".wizard-profile"));
}

let daemon: DaemonHandle | null = null;
let mainWindow: BrowserWindow | null = null;
let portals: PortalManager | null = null;
let quitting = false;

function log(message: string): void {
  process.stderr.write(`[desktop] ${message}\n`);
}

// Animação de despedida: dura só o necessário e roda EM PARALELO com a parada do daemon (o app sai quando os dois acabam).
const FAREWELL_MS = 1900;
const FAREWELL_REDUCED_MS = 600;
function playFarewell(): Promise<void> {
  // Testes de interface fecham o app o tempo todo: sem animação, a menos que o teste da própria animação peça (CALIXTO_FAREWELL=1).
  if (process.env["CALIXTO_E2E"] === "1" && process.env["CALIXTO_FAREWELL"] !== "1") return Promise.resolve();
  const win = mainWindow;
  // sem janela visível (fechada, oculta ou minimizada) não há o que mostrar: não atrasa o encerramento
  if (!win || win.isDestroyed() || !win.isVisible() || win.isMinimized()) return Promise.resolve();
  let reduced = false;
  try {
    reduced = systemPreferences.getAnimationSettings().prefersReducedMotion;
  } catch {
    // sem a informação do sistema: o renderer também consulta o próprio prefers-reduced-motion
  }
  try {
    win.webContents.send("calixto:event", { v: 1, event: "app.farewell", params: { reduced } });
  } catch {
    return Promise.resolve();
  }
  return new Promise((resolve) => setTimeout(resolve, reduced ? FAREWELL_REDUCED_MS : FAREWELL_MS));
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 720,
    minHeight: 480,
    show: false,
    backgroundColor: "#14161a",
    title: "Calixto AI",
    icon: APP_ICON,
    autoHideMenuBar: true,
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      spellcheck: false,
    },
  });
  // Fechar a janela pelo X também passa pelo encerramento normal (com a despedida): sem isso a janela sumiria antes do `before-quit`.
  win.on("close", (event) => {
    if (quitting || !daemon) return; // sem daemon não há o que encerrar com calma: a janela fecha normalmente
    event.preventDefault();
    app.quit();
  });
  const wc = win.webContents;
  wc.setWindowOpenHandler(() => ({ action: "deny" }));
  const keepInside = (event: { preventDefault(): void }, url: string) => {
    if (!isTrustedUrl(url)) event.preventDefault();
  };
  wc.on("will-navigate", keepInside);
  wc.on("will-redirect", keepInside);
  wc.on("will-attach-webview", (event) => event.preventDefault());

  // If the renderer dies the user's data is untouched (it lives in the daemon): bring the page back, but not forever.
  const crashes: number[] = [];
  wc.on("render-process-gone", (_event, details) => {
    if (details.reason === "clean-exit" || quitting) return;
    const now = Date.now();
    crashes.push(now);
    while (crashes.length > 0 && now - crashes[0]! > 60_000) crashes.shift();
    log(`renderer gone (${details.reason}); crash ${crashes.length} in the last minute`);
    if (crashes.length > 5) {
      dialog.showErrorBox("Calixto AI", nt(uiLang, "errWindow"));
      return;
    }
    wc.reload();
  });

  // Navegador dos portais (WebContentsView por cima do card). Os eventos de estado (url, título, carregando) vão ao renderer.
  portals = new PortalManager(win, (payload) => {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send("calixto:event", payload);
  });
  win.on("closed", () => {
    portals?.closeAll();
    portals = null;
  });

  win.once("ready-to-show", () => win.show());
  // Abertura animada: testes de interface (CALIXTO_E2E=1) não a pedem, salvo CALIXTO_SPLASH=1 (o teste da própria animação).
  const splash = process.env["CALIXTO_E2E"] !== "1" || process.env["CALIXTO_SPLASH"] === "1";
  void win.loadURL(`${APP_ORIGIN}/index.html${splash ? "?splash=1" : ""}`);
  return win;
}

const PORTAL_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Mensagens do renderer para os portais. Tudo é validado aqui: o renderer não é confiável. */
async function handlePortalMessage(message: unknown): Promise<unknown> {
  if (!portals || typeof message !== "object" || message === null) return { ok: false, error: "portais indisponíveis" };
  const m = message as Record<string, unknown>;
  try {
    if (m["op"] === "keep") {
      const ids = Array.isArray(m["ids"]) ? m["ids"].filter((x): x is string => typeof x === "string" && PORTAL_ID.test(x)) : [];
      portals.keepOnly(ids);
      return { ok: true };
    }
    const id = m["id"];
    if (typeof id !== "string" || !PORTAL_ID.test(id)) return { ok: false, error: "id de portal inválido" };
    switch (m["op"]) {
      case "open":
        return { ok: true, state: portals.open(id, typeof m["url"] === "string" ? m["url"] : undefined) };
      case "navigate":
        return { ok: true, state: portals.open(id, typeof m["url"] === "string" ? m["url"] : "") };
      case "bounds": {
        const b = typeof m["bounds"] === "object" && m["bounds"] !== null ? (m["bounds"] as Record<string, unknown>) : {};
        const image = await portals.setBounds(
          id,
          { x: b["x"] as number, y: b["y"] as number, width: b["width"] as number, height: b["height"] as number, visible: b["visible"] === true, zoom: b["zoom"] as number },
          m["snapshot"] === true,
        );
        return { ok: true, image };
      }
      case "back":
        portals.back(id);
        return { ok: true };
      case "forward":
        portals.forward(id);
        return { ok: true };
      case "reload":
        portals.reload(id);
        return { ok: true };
      case "stop":
        portals.stop(id);
        return { ok: true };
      case "external":
        return { ok: portals.openExternal(id) };
      case "close":
        portals.close(id);
        return { ok: true };
      case "tree":
        return { ok: true, ...(await portals.accessibilityTree(id)) };
      default:
        return { ok: false, error: "operação de portal desconhecida" };
    }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "erro no portal" };
  }
}

/** Pedido de um agente (CLI) que chegou pelo daemon: executa no portal de verdade e devolve a resposta ao daemon. */
async function answerPortalRequest(params: unknown): Promise<void> {
  const p = (typeof params === "object" && params !== null ? params : {}) as Record<string, unknown>;
  const requestId = typeof p["requestId"] === "string" ? p["requestId"] : "";
  if (!requestId || !daemon) return;
  let result: unknown;
  let failure: string | undefined;
  try {
    const nodeId = typeof p["nodeId"] === "string" ? p["nodeId"] : "";
    if (!portals) throw new Error("os portais não estão disponíveis");
    if (!PORTAL_ID.test(nodeId)) throw new Error("id de portal inválido");
    switch (p["op"]) {
      case "navigate":
        result = await portals.navigate(nodeId, String(p["url"] ?? ""));
        break;
      case "tree":
        result = await portals.accessibilityTree(nodeId);
        break;
      case "click":
        result = { message: typeof p["text"] === "string" && p["text"] !== "" ? await portals.clickText(nodeId, p["text"]) : await portals.click(nodeId, String(p["selector"] ?? "")) };
        break;
      case "fill":
        result = { message: await portals.fill(nodeId, String(p["selector"] ?? ""), String(p["value"] ?? "")) };
        break;
      case "press":
        result = { message: await portals.press(nodeId, String(p["key"] ?? "")) };
        break;
      case "scroll":
        result = await portals.scroll(nodeId, String(p["key"] ?? "down"));
        break;
      case "wait":
        result = { message: await portals.wait(nodeId, String(p["selector"] ?? ""), String(p["text"] ?? ""), Number(p["timeoutMs"] ?? 10_000)) };
        break;
      case "eval":
        result = { message: "executado", data: await portals.evaluate(nodeId, String(p["expression"] ?? "")) };
        break;
      case "text":
        result = await portals.readText(nodeId, String(p["selector"] ?? ""));
        break;
      case "elements":
        result = await portals.elements(nodeId);
        break;
      case "links":
        result = await portals.links(nodeId);
        break;
      case "screenshot":
        result = await portals.screenshot(nodeId, p["fullPage"] === true);
        break;
      case "console":
        result = portals.consoleLogs(nodeId, p["clear"] === true);
        break;
      case "cancel":
        portals.stop(nodeId);
        result = { message: "carregamento interrompido" };
        break;
      default:
        throw new Error("operação de portal desconhecida");
    }
  } catch (error) {
    failure = error instanceof Error ? error.message : "erro no portal";
  }
  try {
    const client = await daemon.getClient();
    await client.request("portal.bridgeReply", { requestId, ok: failure === undefined, ...(failure === undefined ? { result } : { error: failure }) });
  } catch (error) {
    log(`portal reply failed: ${error instanceof Error ? error.message : "unknown"}`);
  }
}

// Idioma dos textos nativos (menu, caixas de erro, diálogos). A interface avisa quando o usuário troca (calixto:uiLanguage);
// a escolha fica num arquivo para valer já na próxima abertura, antes de existir janela. Sem escolha: idioma do sistema.
let uiLang: NativeLang = "pt";
const uiLangFile = (): string => join(app.getPath("userData"), "ui-lang.txt");

function loadUiLang(): void {
  try {
    const saved = readFileSync(uiLangFile(), "utf8").trim();
    uiLang = isNativeLang(saved) ? saved : detectNativeLang(app.getLocale());
  } catch {
    uiLang = detectNativeLang(app.getLocale());
  }
}

function applyMenu(): void {
  // Sem a barra de menus padrão do Electron (Arquivo/Editar/Exibir/Janela/Ajuda): o app tem a própria interface.
  // No macOS o menu não é enfeite: é ele que liga Cmd+C/V/X/Z/A e Cmd+Q, então fica um mínimo com esses atalhos.
  if (process.platform === "darwin") {
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        { label: "Calixto AI", submenu: [{ role: "about" }, { type: "separator" }, { role: "hide" }, { role: "hideOthers" }, { role: "unhide" }, { type: "separator" }, { role: "quit" }] },
        { label: nt(uiLang, "menuEdit"), submenu: [{ role: "undo" }, { role: "redo" }, { type: "separator" }, { role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" }] },
        { label: nt(uiLang, "menuWindow"), submenu: [{ role: "minimize" }, { role: "zoom" }, { role: "close" }] },
      ]),
    );
  } else {
    Menu.setApplicationMenu(null);
  }
}

async function start(): Promise<void> {
  loadUiLang();
  applyMenu();
  const userData = app.getPath("userData");
  try {
    const moved = migrateLegacyData({ appData: app.getPath("appData"), userData, home: homedir() });
    if (moved.userData || moved.home) log(`dados do OpenCanvas AI copiados para o Calixto AI (projetos: ${moved.userData}, notas: ${moved.home})`);
  } catch (error) {
    log(`migração dos dados antigos falhou: ${error instanceof Error ? error.message : "erro desconhecido"}`);
  }
  mkdirSync(userData, { recursive: true });

  daemon = await startDaemon({
    dbPath: join(userData, "calixto.db"),
    entry: AGENTS_ENTRY,
    onUnexpectedExit: (code, signal) => {
      if (quitting) return;
      log(`agents exited unexpectedly (code=${code}, signal=${signal})`);
      dialog.showErrorBox("Calixto AI", nt(uiLang, "errService"));
      app.exit(1);
    },
  });

  // Test hook, only when asked for explicitly. Exposes nothing a renderer can reach.
  if (process.env["CALIXTO_E2E"] === "1") {
    const handle = daemon;
    (globalThis as Record<string, unknown>)["__calixto"] = {
      daemonPid: handle.pid,
      startQuarantined: handle.quarantined,
      // Simulates the connection to the daemon dying for any reason, so the reconnect path can be tested.
      dropConnection: async () => (await handle.getClient()).close(),
    };
  }

  hardenSession((await import("electron")).session.defaultSession);
  protocol.handle(APP_SCHEME, createAppProtocolHandler(RENDERER_ROOT));

  ipcMain.handle("calixto:invoke", async (event, method: unknown, params: unknown) => {
    if (!isTrustedSender(event)) return { ok: false, error: { code: "UNAUTHENTICATED", message: "untrusted sender" } };
    return forward(() => daemon!.getClient(), method, params);
  });
  ipcMain.handle("calixto:startup", (event) => {
    if (!isTrustedSender(event)) return null;
    return { quarantined: daemon!.quarantined, suggestedBackup: daemon!.suggestedBackup, domTerminal: process.env["CALIXTO_TERMINAL_RENDERER"] === "dom" };
  });

  // A interface avisa o idioma em uso: só um código de idioma conhecido é aceito (nada vindo da tela vira caminho ou texto).
  ipcMain.handle("calixto:uiLanguage", (event, lang: unknown) => {
    if (!isTrustedSender(event) || !isNativeLang(lang)) return { ok: false };
    if (lang !== uiLang) {
      uiLang = lang;
      applyMenu();
    }
    try {
      writeFileSync(uiLangFile(), lang, "utf8");
    } catch {
      // sem gravar: vale só nesta sessão
    }
    return { ok: true };
  });

  // Seletor nativo de pasta para o campo "Diretório de Trabalho": quem escolhe é o usuário, na janela do sistema.
  ipcMain.handle("calixto:pickDirectory", async (event, startPath: unknown) => {
    if (!isTrustedSender(event) || !mainWindow || mainWindow.isDestroyed()) return { path: null };
    const result = await dialog.showOpenDialog(mainWindow, {
      title: nt(uiLang, "pickDirectory"),
      properties: ["openDirectory"],
      ...(typeof startPath === "string" && startPath.length > 0 ? { defaultPath: startPath } : {}),
    });
    const picked = result.canceled ? undefined : result.filePaths[0];
    return { path: typeof picked === "string" ? picked : null };
  });

  ipcMain.handle("calixto:portal", async (event, message: unknown) => {
    if (!isTrustedSender(event)) return { ok: false, error: "remetente não confiável" };
    return handlePortalMessage(message);
  });

  daemon.onEvent((event) => {
    if (event.event === "portal.request") {
      void answerPortalRequest(event.params);
      return; // pedido interno do daemon: não é para a tela
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("calixto:event", event);
    }
  });

  mainWindow = createWindow();
}

if (INSTALLER_MODE) {
  void app
    .whenReady()
    .then(() => import("./installer/installer-main.ts"))
    .then((m) => m.runInstaller({ rendererRoot: RENDERER_ROOT, preload: here("./installer/installer-preload.cjs") }))
    .catch((error: unknown) => {
      log(`installer failed: ${error instanceof Error ? error.message : "unknown"}`);
      app.exit(1);
    });
} else if (!app.requestSingleInstanceLock()) {
  // Another instance already owns this user data (and its database). Never run two daemons on one file.
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", (event) => {
    if (quitting || !daemon) return;
    event.preventDefault();
    quitting = true;
    // a parada do daemon começa JÁ (é ela que encerra os terminais com segurança); a despedida só ocupa a tela enquanto isso
    const stopped = daemon
      .stop()
      .catch((error: unknown) => log(`daemon stop failed: ${error instanceof Error ? error.message : "unknown"}`));
    void Promise.all([stopped, playFarewell()]).finally(() => app.quit());
  });
  void app
    .whenReady()
    .then(start)
    .catch((error: unknown) => {
      log(`startup failed: ${error instanceof Error ? error.message : "unknown"}`);
      dialog.showErrorBox("Calixto AI", nt(uiLang, "errStart"));
      app.exit(1);
    });
}
