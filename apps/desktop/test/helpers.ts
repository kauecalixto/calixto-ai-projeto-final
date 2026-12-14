import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron, type ElectronApplication, type Page } from "playwright-core";

// resolve() drops the trailing separator: on Windows `"C:\dir\\"` on a command line escapes the closing quote.
export const APP_DIR = resolve(fileURLToPath(new URL("..", import.meta.url)));
export const PRELOAD_PATH = join(APP_DIR, "src", "preload.cjs");
// `require("electron")` in plain Node returns the path of the Electron executable.
export const ELECTRON_PATH = createRequire(import.meta.url)("electron") as string;

export interface Running {
  app: ElectronApplication;
  page: Page;
  userData: string;
}

export function makeUserData(): string {
  return mkdtempSync(join(tmpdir(), "calixto-e2e-"));
}

export function removeDir(dir: string): void {
  rmSync(dir, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });
}

export async function launch(userData: string, env: Record<string, string> = {}): Promise<Running> {
  // CALIXTO_PACKAGED_DIR=<dist/Calixto-win32-x64>: roda o MESMO teste contra o executável empacotado (validação do instalador)
  const packaged = process.env["CALIXTO_PACKAGED_DIR"] ?? "";
  const app = await electron.launch({
    executablePath: packaged ? join(packaged, "Calixto.exe") : ELECTRON_PATH,
    args: [packaged ? join(packaged, "resources", "app") : APP_DIR, `--user-data-dir=${userData}`],
    env: { ...(process.env as Record<string, string>), CALIXTO_E2E: "1", CALIXTO_TERMINAL_RENDERER: "dom", CALIXTO_USAGE_WINDOWS_PROFILES: "0", ...env },
    timeout: 90_000,
  });
  const page = await app.firstWindow();
  // instrumentação opcional: logs do renderer/processo principal e captura na falha (só com CALIXTO_INSTRUMENT)
  if (process.env["CALIXTO_INSTRUMENT"]) (await import("./instrument.ts")).registerApp(app, page);
  // waitForFunction usa requestAnimationFrame por padrão, e o Chromium PAUSA isso em janela oculta/coberta (várias
  // janelas Electron rodando juntas): a espera travava até o timeout. Intervalo fixo não depende de renderizar.
  const originalWaitForFunction = page.waitForFunction.bind(page) as (...a: unknown[]) => Promise<unknown>;
  (page as unknown as { waitForFunction: unknown }).waitForFunction = (fn: unknown, arg?: unknown, opts?: Record<string, unknown>) =>
    originalWaitForFunction(fn, arg, { polling: 200, ...opts });
  // macOS: a tela do computador de teste pode ser menor que a janela do app, e o macOS não deixa a janela passar da tela
  // (botões do topo e áreas de arrastar ficariam fora). Emula uma janela grande, como no Windows e no Linux.
  if (process.platform === "darwin") {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
  }
  // Wait for the renderer's explicit "startup finished" marker. An empty workspace list is NOT proof of that.
  await page.waitForSelector("body[data-ready=true]", { state: "attached", timeout: 60_000 });
  return { app, page, userData };
}

export const daemonPid = (app: ElectronApplication): Promise<number> =>
  app.evaluate(() => (globalThis as unknown as { __calixto: { daemonPid: number } }).__calixto.daemonPid);

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export async function waitUntil(predicate: () => boolean | Promise<boolean>, timeoutMs: number, label: string): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`timed out waiting for: ${label}`);
}

export async function createWorkspace(page: Page, name: string): Promise<void> {
  await page.fill("#new-name", name);
  await page.click("[data-testid=create]");
  await page.waitForFunction((n) => document.querySelector("[data-testid=title]")?.textContent === n, name);
}

export const waitSaved = (page: Page) =>
  page.waitForFunction(() => document.querySelector("[data-testid=camera-status]")?.textContent === "salvo", undefined, { timeout: 15_000 });

export const text = (page: Page, testId: string) => page.locator(`[data-testid=${testId}]`).innerText();

/** Local HTTP server that counts requests: proof that nothing in the app reached the network. */
export async function startHitCounter(): Promise<{ url: string; hits: () => number; close: () => Promise<void> }> {
  let count = 0;
  const server: Server = createServer((_req, res) => {
    count++;
    res.writeHead(200, { "content-type": "text/plain" }).end("hit");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  return {
    url: `http://127.0.0.1:${port}/`,
    hits: () => count,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

type Reply = { ok: true; result: any } | { ok: false; error: { code: string; message: string } };

/** Calls the same API the renderer uses, from inside the page. */
/** Roda `fn`; se falhar, imprime a tela de cada terminal do projeto atual (ajuda a entender falhas em outro sistema) e repassa o erro. */
export async function withTerminalDump<T>(page: Page, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    try {
      const wsId = await page.evaluate(() => (window as unknown as { __currentWorkspaceId?: string }).__currentWorkspaceId);
      const list = (await invoke(page, "terminal.list", { workspaceId: wsId })) as unknown as { result?: Array<{ id: string; pid: number; state: string }> };
      for (const t of list.result ?? []) {
        const screen = (await invoke(page, "terminal.screen", { workspaceId: wsId, terminalId: t.id })) as unknown as { result?: { lines: string[] } };
        console.error(`--- tela do terminal ${t.id} (pid ${t.pid}, ${t.state}) ---\n${(screen.result?.lines ?? []).join("\n").trimEnd()}\n--- fim ---`);
      }
    } catch {
      // sem como mostrar: o erro original é o que importa
    }
    throw error;
  }
}

export function invoke(page: Page, method: string, params: unknown = {}): Promise<Reply> {
  return page.evaluate(([m, p]) => (window as unknown as { calixto: { invoke(m: string, p: unknown): Promise<Reply> } }).calixto.invoke(m as string, p), [method, params] as const);
}

/** Rejects if `promise` has not settled in `ms`. Needed because page.evaluate on a just-crashed renderer can hang instead of throwing. */
export function withTimeout<T>(promise: Promise<T>, ms: number, label = "operation"): Promise<T> {
  return Promise.race([promise, new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${label} timed out after ${ms} ms`)), ms))]);
}

/**
 * Runs `expression` in the CURRENT renderer through Electron itself. After a renderer crash Playwright's Page handle
 * stays latched on "Target crashed" even though Electron has reloaded the window, so post-crash checks go this way.
 */
export function evalInRenderer<T>(app: ElectronApplication, expression: string): Promise<T> {
  return app.evaluate(
    ({ BrowserWindow }, code) => BrowserWindow.getAllWindows()[0]!.webContents.executeJavaScript(code, true),
    expression,
  ) as Promise<T>;
}
