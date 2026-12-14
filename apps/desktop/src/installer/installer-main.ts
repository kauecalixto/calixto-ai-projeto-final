// Assistente de instalação do Calixto AI (processo principal). Roda como `Calixto.exe --installer --payload <pasta> --stub <Setup.exe>`:
// o Setup.exe nativo extrai o app numa pasta temporária, confere o SHA-256 e abre este assistente, que mostra as telas, copia os arquivos
// (conferindo cada um contra o manifesto), cria os atalhos e registra o app em "Aplicativos e recursos".
// Modo silencioso (/S): sem janela, para automação e testes; sai com um código por tipo de erro.
// Sintaxe apagável do TypeScript, imports com .ts.
import { execFile, spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { app, BrowserWindow, dialog, ipcMain, protocol, screen, shell } from "electron";
import { availableLangs, detectLang } from "./installer-lang.ts";
import { APP_ORIGIN, APP_SCHEME, createAppProtocolHandler, hardenSession, isTrustedSender } from "../security.ts";
import { InstallError, appRunningIn, checkTarget, classify, installFiles, installedVersion, readManifest, type ErrorCode, type Manifest } from "./core.ts";

export interface InstallerEnv {
  readonly rendererRoot: string;
  readonly preload: string;
}

interface Cli {
  readonly payload: string;
  readonly stub: string;
  readonly silent: boolean;
  readonly dir: string;
  readonly noLaunch: boolean;
  readonly noDesktop: boolean;
  readonly noStart: boolean;
}

/** Código de saída do modo silencioso por tipo de erro (0 = instalou). */
export const EXIT_CODES: Record<ErrorCode, number> = {
  NO_SPACE: 30, NO_PERMISSION: 31, APP_RUNNING: 32, FILES_IN_USE: 33, EXTRACT_FAILED: 34, INTEGRITY: 35, UPDATE_FAILED: 36, INCOMPLETE: 37, BAD_TARGET: 38, NOT_EMPTY: 39,
};

function parseCli(argv: readonly string[]): Cli {
  const after = (flag: string) => {
    const i = argv.indexOf(flag);
    return i >= 0 && i + 1 < argv.length ? argv[i + 1]! : "";
  };
  const has = (flag: string) => argv.some((a) => a.toLowerCase() === flag.toLowerCase());
  const d = argv.find((a) => /^\/D=/i.test(a));
  return {
    payload: after("--payload"),
    stub: after("--stub") || process.env["CALIXTO_SETUP_STUB"] || "",
    silent: has("/S"),
    dir: d ? d.slice(3) : "",
    noLaunch: has("/NOLAUNCH") || Boolean(process.env["CALIXTO_NO_LAUNCH"]),
    noDesktop: has("/NODESKTOP"),
    noStart: has("/NOSTART"),
  };
}

export async function runInstaller(env: InstallerEnv): Promise<void> {
  const cli = parseCli(process.argv);
  const LOG = process.env["CALIXTO_SETUP_LOG"] || join(app.getPath("temp"), "calixto-setup.log");
  const log = (m: string) => {
    try {
      appendFileSync(LOG, `${new Date().toISOString().slice(11, 23)} [assistente] ${m}\n`, "utf8");
    } catch {
      // sem log: o assistente segue
    }
  };
  log(`iniciado (silencioso=${cli.silent}) payload=${cli.payload}`);

  // Idioma: o do WINDOWS (nunca o configurado dentro do Calixto AI). Pedido explícito: /LANG=xx, CALIXTO_SETUP_LANG ou o --lang do
  // Setup.exe (que já detectou o mesmo idioma). As traduções são arquivos locais em renderer/installer/locales (sem rede).
  const localesDir = join(env.rendererRoot, "installer", "locales");
  const available = availableLangs(localesDir);
  const langArg = process.argv.find((a) => /^\/LANG=/i.test(a))?.slice(6) || process.env["CALIXTO_SETUP_LANG"] || (process.argv.indexOf("--lang") >= 0 ? process.argv[process.argv.indexOf("--lang") + 1] : "") || "";
  const systemLangs = process.env["CALIXTO_SETUP_UICULTURE"] ? [process.env["CALIXTO_SETUP_UICULTURE"]] : [...app.getPreferredSystemLanguages(), app.getLocale()];
  const lang = detectLang(systemLangs, available, langArg ?? "");
  type Strings = Record<string, string | string[]>;
  const loadCatalog = async (code: string): Promise<Strings> => {
    const get = async (c: string): Promise<Strings> => ((await import(pathToFileURL(join(localesDir, `${c}.js`)).href)) as { default: Strings }).default;
    try {
      return code === "en" ? await get("en") : { ...(await get("en")), ...(await get(code)) };
    } catch {
      return {};
    }
  };
  const S = await loadCatalog(lang);
  const str = (k: string): string => (typeof S[k] === "string" ? (S[k] as string) : k);
  log(`idioma: ${lang} (disponíveis: ${available.join(", ")})`);

  let manifest: Manifest;
  try {
    manifest = readManifest(cli.payload);
  } catch (err) {
    log(`manifesto inválido: ${String(err)}`);
    if (!cli.silent) dialog.showErrorBox("Calixto AI", str("manifestBad"));
    app.exit(EXIT_CODES.INCOMPLETE);
    return;
  }

  const localAppData = process.env["LOCALAPPDATA"] ?? join(app.getPath("home"), "AppData", "Local");
  const overrideDir = process.env["CALIXTO_INSTALL_DIR"] || cli.dir; // instalação em pasta personalizada (testes, /D=)
  const defaultDir = join(localAppData, "Programs", "Calixto AI");
  const regSub = process.env["CALIXTO_REG_SUBKEY"] || "CalixtoAI";

  /** Local de uma instalação anterior registrada no Windows (instalações novas), se houver. */
  const registeredDir = (): Promise<string> =>
    new Promise((resolve) => {
      execFile("reg.exe", ["query", `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${regSub}`, "/v", "InstallLocation"], { windowsHide: true }, (err, out) => {
        const m = !err && /InstallLocation\s+REG_SZ\s+(.+)\r?\n/.exec(out);
        resolve(m ? m[1]!.trim() : "");
      });
    });

  const runStub = (args: string[]): Promise<number> =>
    new Promise((resolve) => {
      if (!cli.stub || !existsSync(cli.stub)) {
        log(`sem o executável auxiliar (${args[0]}): ignorado`);
        resolve(-1);
        return;
      }
      execFile(cli.stub, args, { windowsHide: true, env: { ...process.env, CALIXTO_SETUP_LOG: LOG } }, (err) => {
        // o código de saída do executável auxiliar (0 = ok); qualquer outro erro vira 1
        const c = err ? (err as { code?: unknown }).code : 0;
        resolve(typeof c === "number" ? c : err ? 1 : 0);
      });
    });

  const closeApp = async (dir: string, force: boolean): Promise<boolean> => {
    if (!appRunningIn(dir)) return true;
    log(`fechando o Calixto em ${dir}${force ? " (forçado)" : ""}`);
    await runStub(["--close-app", dir, ...(force ? ["--force"] : [])]);
    return !appRunningIn(dir);
  };

  type Emit = (p: { pct: number; stage: string; detail?: string }) => void;
  interface Opts {
    dir: string;
    desktop: boolean;
    startMenu: boolean;
    forceClose?: boolean;
  }

  async function install(o: Opts, emit: Emit): Promise<{ ok: true; dir: string; version: string; updated: boolean } | { ok: false; code: ErrorCode }> {
    try {
      emit({ pct: 1, stage: "check" });
      const t = checkTarget(o.dir, manifest.totalBytes);
      if (!t.ok) throw new InstallError(t.code!, t.technical ?? "");
      const dest = t.resolved;

      if (appRunningIn(dest)) {
        emit({ pct: 3, stage: "close" });
        let closed = await closeApp(dest, false);
        if (!closed && (o.forceClose || cli.silent)) closed = await closeApp(dest, true);
        if (!closed) throw new InstallError("APP_RUNNING", `${dest} ainda aberto`);
      }

      // versão anterior (OpenCanvas AI): só na instalação padrão; os dados dela ficam onde estão (o Calixto AI os copia ao abrir)
      if (!overrideDir && dest.toLowerCase() === defaultDir.toLowerCase()) {
        const legacy = join(localAppData, "Programs", "OpenCanvas AI");
        try {
          if (existsSync(legacy)) rmSync(legacy, { recursive: true, force: true });
          for (const l of [join(app.getPath("desktop"), "OpenCanvas AI.lnk"), join(app.getPath("appData"), "Microsoft", "Windows", "Start Menu", "Programs", "OpenCanvas AI.lnk")]) rmSync(l, { force: true });
        } catch (err) {
          log(`aviso: versão anterior (OpenCanvas AI) não removida: ${String(err)}`);
        }
      }

      const { updated } = await installFiles({
        payloadDir: cli.payload,
        manifest,
        dest,
        log,
        onProgress: (p) => {
          const frac = p.totalBytes > 0 ? p.doneBytes / p.totalBytes : 1;
          const pct = p.stage === "copy" ? 5 + frac * 82 : p.stage === "swap" ? 89 : 91;
          emit({ pct, stage: p.stage === "copy" ? "copy" : "finish", ...(p.file ? { detail: p.file } : {}) });
        },
      });

      emit({ pct: 92, stage: "shortcuts" });
      const exe = join(dest, "Calixto.exe");
      const icon = join(dest, "resources", "app", "apps", "desktop", "assets", "icon.ico");
      const shortcutRoot = process.env["CALIXTO_SHORTCUT_DIR"];
      const desktopDir = shortcutRoot ? join(shortcutRoot, "Desktop") : app.getPath("desktop");
      const startDir = shortcutRoot ? join(shortcutRoot, "StartMenu") : join(app.getPath("appData"), "Microsoft", "Windows", "Start Menu", "Programs");
      const link = (dir: string) => {
        mkdirSync(dir, { recursive: true });
        const ok = shell.writeShortcutLink(join(dir, "Calixto AI.lnk"), "create", {
          target: exe, cwd: dest, description: str("shortcutDesc"), icon: existsSync(icon) ? icon : exe, iconIndex: 0,
        });
        if (!ok) log(`aviso: não foi possível criar o atalho em ${dir}`);
      };
      if (o.desktop) link(desktopDir);
      if (o.startMenu) link(startDir);

      emit({ pct: 96, stage: "register" });
      const kb = Math.round(manifest.totalBytes / 1024);
      const code = await runStub(["--register", dest, manifest.version, String(kb)]);
      if (code > 0) log(`aviso: registro em Aplicativos e recursos falhou (código ${code})`);

      emit({ pct: 100, stage: "done" });
      log(`instalado: ${dest} versão ${manifest.version} (${updated ? "atualização" : "nova"})`);
      return { ok: true, dir: dest, version: manifest.version, updated };
    } catch (err) {
      const e = classify(err);
      log(`FALHA ${e.code}: ${e.technical}`);
      return { ok: false, code: e.code };
    }
  }

  const launchApp = (dir: string) => {
    const child = spawn(join(dir, "Calixto.exe"), [], { cwd: dir, detached: true, stdio: "ignore", env: { ...process.env, CALIXTO_SETUP_LOG: undefined, CALIXTO_SETUP_STUB: undefined } as NodeJS.ProcessEnv });
    child.unref();
  };

  // ------------------------------------------------------------------------------------------ modo silencioso
  if (cli.silent) {
    const dir = overrideDir || (await registeredDir()) || defaultDir;
    const r = await install({ dir, desktop: !cli.noDesktop, startMenu: !cli.noStart }, () => undefined);
    if (r.ok && !cli.noLaunch) launchApp(r.dir);
    app.exit(r.ok ? 0 : EXIT_CODES[r.code]);
    return;
  }

  // ------------------------------------------------------------------------------------------ janela
  protocol.handle(APP_SCHEME, createAppProtocolHandler(env.rendererRoot));
  hardenSession((await import("electron")).session.defaultSession);

  // Tamanho pela ÁREA DE TRABALHO do Windows em pixels lógicos (resolução / escala, sem a barra de tarefas): a janela nunca passa da
  // tela, qualquer que seja a resolução ou a escala (100%, 125%, 150%...). O conteúdo se adapta e só a área de conteúdo rola.
  // CALIXTO_SETUP_WORKAREA=LxA impõe uma área (testes).
  const forced = /^(\d+)x(\d+)$/.exec(process.env["CALIXTO_SETUP_WORKAREA"] ?? "");
  const work = forced ? { width: Number(forced[1]), height: Number(forced[2]) } : screen.getPrimaryDisplay().workAreaSize;
  const MARGIN = 16;
  const winW = Math.max(480, Math.min(960, work.width - MARGIN));
  const winH = Math.max(380, Math.min(680, work.height - MARGIN));
  const win = new BrowserWindow({
    width: winW, height: winH, minWidth: Math.min(780, winW), minHeight: Math.min(440, winH), useContentSize: true, resizable: true, maximizable: false, frame: false, show: false,
    backgroundColor: "#0e1018", title: str("windowTitle"), icon: join(env.rendererRoot, "..", "assets", "icon.png"),
    webPreferences: { preload: env.preload, contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, spellcheck: false },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  let installing = false;
  let finished = false;
  win.on("close", (e) => {
    if (installing) e.preventDefault(); // não se fecha no meio da cópia
  });
  win.once("ready-to-show", () => {
    win.show();
    try {
      writeFileSync(join(cli.payload, ".wizard-ready"), "1"); // o Setup.exe esconde a tela de preparo
    } catch {
      // só um aviso visual
    }
  });
  win.on("closed", () => app.exit(finished ? 0 : 3));

  const trusted = (e: Parameters<typeof isTrustedSender>[0]) => isTrustedSender(e);
  ipcMain.handle("setup:info", async (e) => {
    if (!trusted(e)) return null;
    const reg = await registeredDir();
    // com pasta escolhida (/D= ou variável) só ela conta; senão, a registrada no Windows ou a padrão
    const existingDir = overrideDir
      ? installedVersion(overrideDir) ? overrideDir : ""
      : reg && installedVersion(reg) ? reg : existsSync(defaultDir) && installedVersion(defaultDir) ? defaultDir : "";
    return {
      version: manifest.version, totalBytes: manifest.totalBytes, lang, logFile: LOG,
      defaultDir: overrideDir || existingDir || defaultDir,
      existing: existingDir ? { dir: existingDir, version: installedVersion(existingDir) } : null,
    };
  });
  ipcMain.handle("setup:pick", async (e, start: unknown) => {
    if (!trusted(e)) return null;
    const r = await dialog.showOpenDialog(win, { title: str("pickTitle"), properties: ["openDirectory", "createDirectory"], ...(typeof start === "string" && start ? { defaultPath: start } : {}) });
    return r.canceled ? null : (r.filePaths[0] ?? null);
  });
  ipcMain.handle("setup:check", (e, dir: unknown) => {
    if (!trusted(e) || typeof dir !== "string") return null;
    const c = checkTarget(dir, manifest.totalBytes);
    return { ok: c.ok, code: c.code ?? null, freeBytes: c.freeBytes, requiredBytes: c.requiredBytes, existingVersion: c.existingVersion, resolved: c.resolved };
  });
  ipcMain.handle("setup:install", async (e, raw: unknown) => {
    if (!trusted(e) || typeof raw !== "object" || raw === null) return { ok: false, code: "BAD_TARGET" };
    const o = raw as Record<string, unknown>;
    if (installing || typeof o["dir"] !== "string") return { ok: false, code: "BAD_TARGET" };
    installing = true;
    try {
      const r = await install(
        { dir: o["dir"], desktop: o["desktop"] === true, startMenu: o["startMenu"] === true, forceClose: o["forceClose"] === true },
        (p) => {
          if (!win.isDestroyed()) win.webContents.send("setup:progress", p);
        },
      );
      if (r.ok) finished = true;
      return r;
    } finally {
      installing = false;
    }
  });
  ipcMain.handle("setup:launch", (e, dir: unknown) => {
    if (!trusted(e) || typeof dir !== "string") return false;
    launchApp(dir);
    return true;
  });
  ipcMain.handle("setup:openLog", (e) => {
    if (!trusted(e)) return false;
    shell.showItemInFolder(LOG);
    return true;
  });
  ipcMain.handle("setup:window", (e, what: unknown) => {
    if (!trusted(e)) return false;
    if (what === "minimize") win.minimize();
    if (what === "close" && !installing) win.close();
    return true;
  });

  void win.loadURL(`${APP_ORIGIN}/installer/index.html`);
}
