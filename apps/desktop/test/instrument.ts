import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync } from "node:fs";
import { freemem } from "node:os";
import { join } from "node:path";
import type { ElectronApplication, Page } from "playwright-core";

/**
 * Instrumentação da suíte de interface. Só existe quando CALIXTO_INSTRUMENT=<pasta> está definida; sem ela nada é carregado
 * e os testes se comportam exatamente como antes. Grava um registro por linha (events.jsonl) com: início e fim de cada teste,
 * duração, memória livre, processos que importam (Electron, Node, ConPTY/conhost, shells), logs do processo principal e do
 * renderer, e, na falha, capturas de tela e o estado dos processos. Só observa: não muda tempos nem ordem dos testes.
 */
export const DIR = process.env["CALIXTO_INSTRUMENT"] ?? "";
export const enabled = DIR !== "";

interface Live {
  readonly app: ElectronApplication;
  readonly page: Page;
  readonly pid: number | undefined;
  readonly startedAt: number;
  readonly main: string[];
  readonly renderer: string[];
  closed: boolean;
}
// no globalThis: o helpers e o setup podem carregar este módulo em instâncias separadas
const G = globalThis as { __e2eLive?: Set<Live> };
const live: Set<Live> = (G.__e2eLive ??= new Set<Live>());
/** Teste corrente e quais falhas já foram capturadas (preenchido pelo setup). */
export const state = ((globalThis as { __e2eState?: { task: { id: string; name: string; result?: { state?: string; errors?: unknown[] } } | null; captured: Set<string> } }).__e2eState ??= { task: null, captured: new Set<string>() });
const RING = 300;
const ring = (a: string[], s: string): void => {
  a.push(`${new Date().toISOString().slice(11, 23)} ${s}`);
  if (a.length > RING) a.shift();
};

export function logEvent(kind: string, data: Record<string, unknown>): void {
  if (!enabled) return;
  mkdirSync(DIR, { recursive: true });
  appendFileSync(join(DIR, "events.jsonl"), JSON.stringify({ t: new Date().toISOString(), kind, ...data }) + "\n");
}

export interface ProcSummary {
  readonly [name: string]: { readonly n: number; readonly mb: number };
}
const WATCH = ["electron.exe", "node.exe", "conhost.exe", "openconsole.exe", "powershell.exe", "pwsh.exe", "cmd.exe"];

/** Uma única chamada ao tasklist (~150 ms): quantos processos de cada tipo e quanta memória. */
export function procSummary(): ProcSummary {
  const out: Record<string, { n: number; mb: number }> = {};
  try {
    const txt = execFileSync("tasklist", ["/FO", "CSV", "/NH"], { encoding: "utf8", timeout: 8000, windowsHide: true });
    for (const line of txt.split(/\r?\n/)) {
      const m = line.match(/^"([^"]+)","(\d+)","[^"]*","\d+","([^"]+)"/);
      if (!m) continue;
      const name = m[1]!.toLowerCase();
      if (!WATCH.includes(name)) continue;
      const kb = Number(m[3]!.replace(/[^\d]/g, "")) || 0;
      const cur = out[name] ?? { n: 0, mb: 0 };
      out[name] = { n: cur.n + 1, mb: cur.mb + Math.round(kb / 1024) };
    }
  } catch (e) {
    out["erro"] = { n: 1, mb: 0 };
    void e;
  }
  return out;
}

export const freeMb = (): number => Math.round(freemem() / 1048576);

/** Chamado por helpers.launch: guarda a janela e liga a coleta de logs (renderer e processo principal). */
export function registerApp(app: ElectronApplication, page: Page): void {
  if (!enabled) return;
  const entry: Live = { app, page, pid: app.process().pid, startedAt: Date.now(), main: [], renderer: [], closed: false };
  live.add(entry);
  page.on("console", (m) => ring(entry.renderer, `[${m.type()}] ${m.text().slice(0, 400)}`));
  page.on("pageerror", (e) => ring(entry.renderer, `[pageerror] ${String(e.message).slice(0, 400)}`));
  page.on("crash", () => ring(entry.renderer, "[crash] o renderer travou"));
  page.on("close", () => ring(entry.renderer, "[page close]"));
  const proc = app.process();
  proc.stderr?.on("data", (d: Buffer) => ring(entry.main, String(d).trim().slice(0, 500)));
  proc.stdout?.on("data", (d: Buffer) => ring(entry.main, String(d).trim().slice(0, 500)));
  proc.on("exit", (code, signal) => ring(entry.main, `[exit] code=${code} signal=${signal}`));
  // O arquivo de teste fecha o aplicativo no próprio afterEach, ANTES de qualquer gancho da raiz. Por isso a captura da falha
  // (inclui timeout) acontece aqui, no instante em que o fechamento é pedido e a janela ainda está aberta.
  const originalClose = app.close.bind(app);
  (app as { close: () => Promise<void> }).close = async () => {
    try {
      const task = state.task;
      if (task && task.result?.state === "fail" && !state.captured.has(task.id)) {
        state.captured.add(task.id);
        await captureFailure(task.name, task.result.errors?.[0] ?? "falhou");
      }
    } catch {
      // a instrumentação nunca muda o resultado do teste
    }
    return originalClose();
  };
  app.on("close", () => {
    entry.closed = true;
    live.delete(entry); // app fechado: o objeto do Playwright não pode mais ser usado
  });
  logEvent("app-launched", { pid: proc.pid, freeMb: freeMb() });
}

/** Na falha: capturas de tela, logs recentes e processos. Tenta todas as janelas ainda abertas. */
export async function captureFailure(testName: string, error: unknown): Promise<void> {
  if (!enabled) return;
  try {
    await captureFailureInner(testName, error);
  } catch (e) {
    logEvent("instrument-error", { where: "captureFailure", error: String((e as Error)?.message ?? e).slice(0, 300) });
  }
}

async function captureFailureInner(testName: string, error: unknown): Promise<void> {
  const safe = testName.replace(/[^\w.-]+/g, "_").slice(0, 80);
  const shots: string[] = [];
  const logs: Array<{ pid: number | undefined; closed: boolean; main: string[]; renderer: string[] }> = [];
  let i = 0;
  for (const l of live) {
    logs.push({ pid: l.pid, closed: l.closed, main: [...l.main], renderer: [...l.renderer] });
    if (l.closed) continue;
    try {
      const path = join(DIR, `fail-${safe}-${i++}.png`);
      await l.page.screenshot({ path, timeout: 6000 });
      shots.push(path);
    } catch (e) {
      shots.push(`(sem captura: ${String((e as Error).message).slice(0, 80)})`);
    }
  }
  logEvent("failure", {
    test: testName,
    error: String((error as Error)?.message ?? error).slice(0, 800),
    shots,
    freeMb: freeMb(),
    procs: procSummary(),
    apps: logs,
  });
}

export const liveCount = (): number => [...live].filter((l) => !l.closed).length;
