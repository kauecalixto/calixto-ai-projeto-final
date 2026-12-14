import { execFile } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as nodePty from "node-pty";
import { renderScreen } from "./screen.ts";
import { ensureSpawnHelperExecutable } from "./spawn-helper.ts";

/** O `spawn-helper` do node-pty só precisa ser conferido uma vez por processo. */
let spawnHelperChecked = false;

export const SHELLS = ["cmd", "powershell", "wsl"] as const;

/** Nome de distribuição WSL aceito: vai como argumento separado para `wsl.exe -d`, nunca por um shell. */
export const WSL_DISTRO = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export type ShellKind = (typeof SHELLS)[number];

export class LimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LimitError";
  }
}
export class TerminalNotFoundError extends Error {
  constructor(id: string) {
    super(`terminal not found: ${id}`);
    this.name = "TerminalNotFoundError";
  }
}
export class TerminalStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TerminalStateError";
  }
}

export interface TerminalInfo {
  readonly id: string;
  readonly workspaceId: string;
  readonly shell: ShellKind;
  readonly pid: number;
  readonly cols: number;
  readonly rows: number;
  readonly state: "running" | "exited";
  readonly exitCode: number | null;
  readonly createdAt: string;
  /** Quando o programa escreveu por último: é daí que se sabe se o agente está trabalhando ou parado (o estado gravado no banco nunca muda sozinho). */
  readonly lastOutputAt: string;
}

export type PtyEvent =
  | { readonly kind: "data"; readonly id: string; readonly workspaceId: string; readonly data: string }
  | { readonly kind: "exit"; readonly id: string; readonly workspaceId: string; readonly exitCode: number; readonly signal: number | null };

export interface PtyManagerOptions {
  readonly maxSessions?: number;
  readonly maxPerWorkspace?: number;
  readonly scrollbackChars?: number;
  /** Output is batched for this long before being emitted, so a chatty program cannot flood the clients. */
  readonly flushMs?: number;
  /** Exited terminals stay readable (scrollback) this long, then are forgotten. */
  readonly exitedRetentionMs?: number;
  readonly cwd?: string;
  readonly toolsDir?: string;
  readonly now?: () => string;
  readonly newId?: () => string;
}

export const LIMITS = { maxWriteChars: 64 * 1024, maxCols: 500, maxRows: 200, flushImmediatelyChars: 32 * 1024 } as const;

/**
 * Variables that must never reach a user's shell: the daemon runs in Electron's Node mode, and a child that inherits
 * ELECTRON_RUN_AS_NODE would turn every Electron program started from the terminal into plain Node.
 */
const BLOCKED_ENV = new RegExp(
  "^(ELECTRON_|CALIXTO_|NODE_OPTIONS$" +
    // Identificadores da SESSÃO do Claude Code que abriu o daemon (incluindo socket e token de mensagens): um agente
    // filho herdá-los herda o canal do pai e perde o histórico próprio ("Transcript saving is off"). Configuração do
    // usuário (ANTHROPIC_*, CLAUDE_CODE_USE_BEDROCK, CLAUDE_CODE_OAUTH_TOKEN...) continua passando.
    "|CLAUDECODE$|CLAUDE_CODE_(CHILD_SESSION|ENTRYPOINT|EXECPATH|MESSAGING_|SESSION_)|CLAUDE_(EFFORT|PID)$|CLAUDE_AGENT_SDK_)",
  "i",
);

export function cleanEnv(base: NodeJS.ProcessEnv): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(base)) {
    if (value === undefined || BLOCKED_ENV.test(key)) continue;
    env[key] = value;
  }
  return env;
}

/**
 * Puts `dir` first on PATH keeping ONE key. Windows environment names are case-insensitive: writing both `PATH` and
 * `Path` yields a block with a repeated name, which breaks programs (even PowerShell's `Get-ChildItem Env:`).
 */
export function prependPath(env: Record<string, string>, dir: string, platform: NodeJS.Platform = process.platform): void {
  const keys = Object.keys(env).filter((k) => k.toLowerCase() === "path");
  const name = keys.find((k) => k === "Path") ?? keys[0] ?? (platform === "win32" ? "Path" : "PATH");
  const current = keys.map((k) => env[k]).find((v) => v) ?? "";
  for (const k of keys) delete env[k];
  // sem PATH anterior, nada de separador sobrando: uma entrada vazia no PATH significaria "a pasta atual"
  env[name] = current ? `${dir}${platform === "win32" ? ";" : ":"}${current}` : dir;
}

/** Keeps the most recent output only, never more than `limit` characters. */
class Scrollback {
  #chunks: string[] = [];
  #length = 0;
  readonly #limit: number;
  // No `constructor(private readonly x)` here: parameter properties are not supported by Node's type stripping,
  // which is how the daemon really loads this file (tests run through esbuild and would not notice).
  constructor(limit: number) {
    this.#limit = limit;
  }
  push(text: string): void {
    this.#chunks.push(text);
    this.#length += text.length;
    while (this.#length > this.#limit && this.#chunks.length > 0) {
      const over = this.#length - this.#limit;
      const first = this.#chunks[0]!;
      if (first.length <= over) {
        this.#chunks.shift();
        this.#length -= first.length;
      } else {
        this.#chunks[0] = first.slice(over); // may start mid-escape-sequence: acceptable for a rolling window
        this.#length -= over;
      }
    }
  }
  toString(): string {
    return this.#chunks.join("");
  }
}

interface Session {
  readonly info: { -readonly [K in keyof TerminalInfo]: TerminalInfo[K] };
  readonly token: string;
  readonly proc: nodePty.IPty;
  readonly scrollback: Scrollback;
  pending: string;
  flushTimer: NodeJS.Timeout | null;
  exited: Promise<void>;
  evictTimer: NodeJS.Timeout | null;
}

/** Só nos testes de interface (CALIXTO_E2E=1), fora do Windows: bash/zsh sem arquivos de inicialização e com prompt curto. */
function plainShellForTests(file: string, args: string[], env: Record<string, string>): string[] {
  if (process.env["CALIXTO_E2E"] !== "1" || process.platform === "win32") return args;
  const name = basename(file);
  if (name === "bash") {
    env["PS1"] = "$ ";
    return ["--noprofile", "--norc"];
  }
  if (name === "zsh") {
    env["PROMPT"] = "$ ";
    return ["-f"];
  }
  return args;
}

/**
 * Qual programa abrir para cada `shell` do protocolo. No Windows são os de sempre. No macOS e no Linux "cmd" e "powershell"
 * (os nomes do contrato) significam "o shell padrão do sistema": $SHELL, ou zsh no macOS e bash no Linux. "wsl" só existe no Windows.
 */
export function shellCommand(
  shell: ShellKind,
  distro?: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): { file: string; args: string[] } {
  if (platform !== "win32") {
    const fallback = platform === "darwin" ? "/bin/zsh" : "/bin/bash";
    const configured = env["SHELL"];
    return { file: configured && configured.startsWith("/") ? configured : fallback, args: ["-l"] };
  }
  return shell === "powershell"
    ? { file: "powershell.exe", args: ["-NoLogo"] }
    : shell === "wsl"
      ? // O diretório atual do Windows é traduzido pelo próprio WSL (C:\x vira /mnt/c/x).
        { file: "wsl.exe", args: distro ? ["-d", distro] : [] }
      : { file: env["ComSpec"] ?? "cmd.exe", args: [] };
}

function taskkillTree(pid: number): Promise<void> {
  return new Promise((resolve) => {
    execFile("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true }, () => resolve());
  });
}

/** macOS/Linux: o shell do PTY lidera a própria sessão, então o grupo de processos tem o mesmo id; derruba o grupo todo. */
function killProcessGroup(pid: number): void {
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // já terminou
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms).unref());

/**
 * Terminals owned by the daemon. They live and die with the daemon, not with any client: a UI that crashes or
 * reconnects finds them still running, with their recent output available through `scrollback`.
 *
 * Every operation takes the workspace id and treats a terminal of another workspace as "not found".
 */
export class PtyManager {
  readonly #sessions = new Map<string, Session>();
  readonly #tokens = new Map<string, { terminalId: string; workspaceId: string }>();
  #pipePath: string | null = null;
  readonly #listeners = new Set<(event: PtyEvent) => void>();
  readonly #opts: Required<Omit<PtyManagerOptions, "cwd">> & { cwd: string };

  constructor(options: PtyManagerOptions = {}) {
    this.#opts = {
      maxSessions: options.maxSessions ?? 48,
      maxPerWorkspace: options.maxPerWorkspace ?? 32,
      scrollbackChars: options.scrollbackChars ?? 256 * 1024,
      flushMs: options.flushMs ?? 16,
      exitedRetentionMs: options.exitedRetentionMs ?? 5 * 60_000,
      cwd: options.cwd ?? homedir(),
      // Relative to THIS file (repo root in dev, resources/app when packaged), never to process.cwd(): the daemon is
      // started by Electron with an unrelated working directory, which left `calixto` off the agents' PATH.
      toolsDir: options.toolsDir ?? fileURLToPath(new URL("../../../../scripts/agent-tools", import.meta.url)),
      now: options.now ?? (() => new Date().toISOString()),
      newId: options.newId ?? (() => randomUUID()),
    };
  }

  setPipePath(path: string): void {
    this.#pipePath = path;
  }

  verifyToken(token: string): { terminalId: string; workspaceId: string } | null {
    if (typeof token !== "string" || token.length < 32) return null;
    const given = Buffer.from(token, "utf8");
    for (const [storedToken, info] of this.#tokens) {
      const stored = Buffer.from(storedToken, "utf8");
      if (given.length === stored.length && timingSafeEqual(given, stored)) {
        return info;
      }
    }
    return null;
  }

  tokenForTerminal(workspaceId: string, terminalId: string): string | undefined {
    for (const [t, info] of this.#tokens) {
      if (info.workspaceId === workspaceId && info.terminalId === terminalId) return t;
    }
    return undefined;
  }

  onEvent(listener: (event: PtyEvent) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #emit(event: PtyEvent): void {
    for (const listener of this.#listeners) {
      try {
        listener(event);
      } catch {
        // a broken listener must not stop terminal output or other listeners
      }
    }
  }

  create(
    workspaceId: string,
    options: { shell?: ShellKind; cols?: number; rows?: number; command?: string; cwd?: string; distro?: string } = {},
  ): TerminalInfo {
    const live = [...this.#sessions.values()].filter((s) => s.info.state === "running");
    if (live.length >= this.#opts.maxSessions) throw new LimitError(`at most ${this.#opts.maxSessions} running terminals`);
    if (live.filter((s) => s.info.workspaceId === workspaceId).length >= this.#opts.maxPerWorkspace) {
      throw new LimitError(`at most ${this.#opts.maxPerWorkspace} running terminals per workspace`);
    }
    if (options.cwd !== undefined && !existsSync(options.cwd)) throw new LimitError("cwd does not exist");
    const shell = options.shell ?? (options.command ? "powershell" : "cmd");
    if (options.distro !== undefined && !WSL_DISTRO.test(options.distro)) throw new LimitError("invalid WSL distribution name");
    const cols = options.cols ?? 80;
    const rows = options.rows ?? 24;
    const id = this.#opts.newId();
    const token = randomBytes(32).toString("hex");
    const env = cleanEnv(process.env);
    if (this.#pipePath) env.CALIXTO_PIPE = this.#pipePath;
    env.CALIXTO_TERMINAL_ID = id;
    env.CALIXTO_TOKEN = token;
    env.TERM = "xterm-256color";
    env.COLORTERM = "truecolor";
    env.FORCE_COLOR = "3";
    env.CLAUDE_CODE_FORCE_COLOR = "1";
    env.CLICOLOR = "1";
    env.CLICOLOR_FORCE = "1";
    env.NPM_CONFIG_COLOR = "always";
    env.BASH_SILENCE_DEPRECATION_WARNING = "1"; // macOS: o bash 3.2 avisa "o shell padrão agora é zsh" a cada terminal
    env.NODE_DISABLE_COLORS = "0";
    // NO_COLOR contradicts everything above: a terminal that asks for colour must not inherit it (agy turns monochrome).
    delete env.NO_COLOR;
    if (this.#opts.toolsDir) {
      prependPath(env, this.#opts.toolsDir);
      // Caminho completo para agentes cujo PATH foi reescrito.
      env.CALIXTO_CLI = join(this.#opts.toolsDir, process.platform === "win32" ? "calixto.cmd" : "calixto");
      // The CLI runs on the same runtime as the daemon, so it works on machines without Node installed.
      env.CALIXTO_NODE = process.execPath;
    }

    if (!spawnHelperChecked) {
      spawnHelperChecked = true;
      try {
        ensureSpawnHelperExecutable();
      } catch {
        // sem permissão para corrigir: o erro de spawn que vier depois já diz o que houve
      }
    }
    const resolved = shellCommand(shell, shell === "wsl" ? options.distro : undefined);
    const file = resolved.file;
    const args = plainShellForTests(file, resolved.args, env);
    const proc = nodePty.spawn(file, args, {
      name: "xterm-256color",
      cols,
      rows,
      cwd: options.cwd ?? this.#opts.cwd,
      env,
      ...(process.platform === "win32" ? { useConpty: true } : {}),
    });
    let markExited!: () => void;
    const session: Session = {
      info: { id, workspaceId, shell, pid: proc.pid, cols, rows, state: "running", exitCode: null, createdAt: this.#opts.now(), lastOutputAt: this.#opts.now() },
      token,
      proc,
      scrollback: new Scrollback(this.#opts.scrollbackChars),
      pending: "",
      flushTimer: null,
      exited: new Promise<void>((resolve) => (markExited = resolve)),
      evictTimer: null,
    };
    this.#tokens.set(token, { terminalId: id, workspaceId });
    this.#sessions.set(id, session);

    proc.onData((data) => {
      session.info.lastOutputAt = this.#opts.now();
      session.scrollback.push(data);
      session.pending += data;
      if (session.pending.length >= LIMITS.flushImmediatelyChars) this.#flush(session);
      else if (!session.flushTimer) session.flushTimer = setTimeout(() => this.#flush(session), this.#opts.flushMs);
    });
    proc.onExit(({ exitCode, signal }) => {
      this.#tokens.delete(session.token);
      this.#flush(session);
      session.info.state = "exited";
      session.info.exitCode = exitCode;
      this.#emit({ kind: "exit", id, workspaceId, exitCode, signal: signal ?? null });
      markExited();
      session.evictTimer = setTimeout(() => this.#sessions.delete(id), this.#opts.exitedRetentionMs);
      session.evictTimer.unref();
    });
    const command = options.command?.replace(/[\r\n]+/g, " ").trim();
    if (command) proc.write(`${command}\r`);
    return { ...session.info };
  }

  #flush(session: Session): void {
    if (session.flushTimer) {
      clearTimeout(session.flushTimer);
      session.flushTimer = null;
    }
    if (session.pending.length === 0) return;
    const data = session.pending;
    session.pending = "";
    try {
      const dir = join(homedir(), ".calixto", "workspaces", session.info.workspaceId, "terminals");
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
      appendFileSync(join(dir, `${session.info.id}.scrollback`), data, "utf8");
    } catch {
      // ignore disk persistence failure
    }
    this.#emit({ kind: "data", id: session.info.id, workspaceId: session.info.workspaceId, data });
  }

  #get(workspaceId: string, id: string): Session {
    const session = this.#sessions.get(id);
    if (!session || session.info.workspaceId !== workspaceId) throw new TerminalNotFoundError(id);
    return session;
  }

  list(workspaceId: string): TerminalInfo[] {
    return [...this.#sessions.values()].filter((s) => s.info.workspaceId === workspaceId).map((s) => ({ ...s.info }));
  }

  scrollback(workspaceId: string, id: string): string {
    return this.#get(workspaceId, id).scrollback.toString();
  }

  /** What a person would see in the terminal right now (scrolled-off lines first), not the raw escape stream. */
  screen(workspaceId: string, id: string): string[] {
    const session = this.#get(workspaceId, id);
    return renderScreen(session.scrollback.toString(), session.info.cols, session.info.rows).lines;
  }

  /**
   * Types a prompt into the terminal and presses Enter. The Enter is a SEPARATE write after a short pause: full-screen
   * agent CLIs (Claude Code, Antigravity) treat "text + Enter" arriving in one chunk as a paste and never submit it.
   */
  async deliverPrompt(workspaceId: string, id: string, prompt: string): Promise<void> {
    const session = this.#get(workspaceId, id);
    if (session.info.state !== "running") throw new TerminalStateError("terminal has exited");
    session.proc.write(prompt.replace(/[\r\n]+$/, ""));
    await sleep(300);
    if (session.info.state !== "running") throw new TerminalStateError("terminal has exited");
    session.proc.write("\r");
  }

  write(workspaceId: string, id: string, data: string): void {
    const session = this.#get(workspaceId, id);
    if (session.info.state !== "running") throw new TerminalStateError("terminal has exited");
    if (data.length > LIMITS.maxWriteChars) throw new LimitError(`write larger than ${LIMITS.maxWriteChars} characters`);
    session.proc.write(data);
  }

  resize(workspaceId: string, id: string, cols: number, rows: number): void {
    const session = this.#get(workspaceId, id);
    if (session.info.state !== "running") throw new TerminalStateError("terminal has exited");
    if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 1 || rows < 1 || cols > LIMITS.maxCols || rows > LIMITS.maxRows) {
      throw new LimitError("terminal size out of range");
    }
    session.proc.resize(cols, rows);
    session.info.cols = cols;
    session.info.rows = rows;
  }

  /**
   * Ends the terminal AND everything it started, waits until it is really gone, then forgets it.
   * Killing an already-exited terminal just removes it.
   */
  async kill(workspaceId: string, id: string): Promise<void> {
    const session = this.#get(workspaceId, id);
    this.#tokens.delete(session.token);
    await this.#terminate(session);
    if (session.evictTimer) clearTimeout(session.evictTimer);
    this.#sessions.delete(id);
  }

  async #terminate(session: Session): Promise<void> {
    if (session.info.state === "exited") return;
    try {
      session.proc.kill();
    } catch {
      // already gone
    }
    if (await this.#exitedWithin(session, 1500)) return;
    // node-pty's own kill did not finish the job: end the whole tree by pid.
    if (process.platform === "win32") await taskkillTree(session.info.pid);
    else killProcessGroup(session.info.pid);
    await this.#exitedWithin(session, 3000);
  }

  async #exitedWithin(session: Session, ms: number): Promise<boolean> {
    return Promise.race([session.exited.then(() => true), sleep(ms).then(() => false)]);
  }

  /** Called when a workspace is deleted: its terminals must not outlive it. */
  async killWorkspace(workspaceId: string): Promise<void> {
    const ids = [...this.#sessions.values()].filter((s) => s.info.workspaceId === workspaceId).map((s) => s.info.id);
    await Promise.all(ids.map((id) => this.kill(workspaceId, id).catch(() => undefined)));
  }

  async killAll(): Promise<void> {
    await Promise.all([...this.#sessions.values()].map((s) => this.#terminate(s)));
    for (const session of this.#sessions.values()) {
      if (session.evictTimer) clearTimeout(session.evictTimer);
      if (session.flushTimer) clearTimeout(session.flushTimer);
    }
    this.#sessions.clear();
  }
}
