import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { AgentsClient } from "@calixto/protocol/client";
import type { WireEvent } from "@calixto/protocol";

export type DesktopEvent =
  | WireEvent
  | { v: 1; event: "daemon.reconnected"; params: Record<string, never> };

export interface DaemonHandle {
  /** A live client. If the connection dropped (for any reason) this reconnects first; concurrent callers share one attempt. */
  getClient(): Promise<AgentsClient>;
  readonly pid: number;
  readonly pipe: string;
  readonly quarantined: { path: string; reason: string } | null;
  readonly suggestedBackup: string | null;
  /** Asks the daemon to finish cleanly, then forces it after `graceMs`. Resolves once the process is gone. */
  stop(graceMs?: number): Promise<void>;
  /** Subscribes to daemon events and desktop lifecycle events. Re-attached across client reconnections. */
  onEvent(listener: (event: DesktopEvent) => void): () => void;
}

interface StartupLine {
  pipe: string;
  quarantined: { path: string; reason: string } | null;
  suggestedBackup: string | null;
}

/**
 * Runs agents as its own process using THIS executable in Node mode (ELECTRON_RUN_AS_NODE), so the product
 * does not depend on a Node installation. The session token goes over stdin, never argv or the environment.
 *
 * Lifetime: the daemon stops when its stdin closes, so it can never outlive the main process (no orphans).
 */
export async function startDaemon(options: {
  dbPath: string;
  entry: string;
  onUnexpectedExit?: (code: number | null, signal: NodeJS.Signals | null) => void;
  startupTimeoutMs?: number;
}): Promise<DaemonHandle> {
  const token = randomBytes(32).toString("hex");
  const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", options.entry], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", CALIXTO_DB: options.dbPath },
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  let stopping = false;
  // Ao fechar qualquer terminal o node-pty (Windows) dispara um auxiliar que imprime "AttachConsole failed" porque o shell já saiu:
  // é ruído sem efeito (o terminal fecha normalmente), então não polui o log. Qualquer outra saída de erro continua passando.
  child.stderr.on("data", (d: Buffer) => {
    if (d.includes("conpty_console_list_agent") && d.includes("AttachConsole failed")) return;
    process.stderr.write(d);
  });
  child.on("exit", (code, signal) => {
    if (!stopping) options.onUnexpectedExit?.(code, signal);
  });
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));

  const kill = async () => {
    stopping = true;
    child.kill("SIGKILL");
    await exited;
  };

  let startup: StartupLine;
  try {
    child.stdin.write(`${token}\n`);
    startup = await new Promise<StartupLine>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("agents did not start in time")), options.startupTimeoutMs ?? 20_000);
      let buffer = "";
      child.stdout.on("data", (d: Buffer) => {
        buffer += d.toString("utf8");
        const newline = buffer.indexOf("\n");
        if (newline < 0) return;
        clearTimeout(timer);
        try {
          resolve(JSON.parse(buffer.slice(0, newline)) as StartupLine);
        } catch {
          reject(new Error("agents printed an invalid startup line"));
        }
      });
      child.once("exit", () => {
        clearTimeout(timer);
        reject(new Error("agents exited during startup"));
      });
    });
  } catch (error) {
    await kill();
    throw error;
  }

  const connect = () => AgentsClient.connect(startup.pipe, token, { clientName: "desktop-main", timeoutMs: 15_000 });
  let client: AgentsClient;
  try {
    client = await connect();
  } catch (error) {
    await kill();
    throw error;
  }

  const eventListeners = new Set<(event: DesktopEvent) => void>();
  const dispatch = (event: DesktopEvent) => {
    for (const listener of eventListeners) {
      try {
        listener(event);
      } catch {
        // ignore broken listener
      }
    }
  };

  let clientCleanup = client.onEvent(dispatch);
  let reconnecting: Promise<AgentsClient> | null = null;

  return {
    async getClient() {
      if (!client.closed) return client;
      reconnecting ??= connect()
        .then((fresh) => {
          clientCleanup();
          client = fresh;
          clientCleanup = fresh.onEvent(dispatch);
          dispatch({ v: 1, event: "daemon.reconnected", params: {} });
          return fresh;
        })
        .finally(() => {
          reconnecting = null;
        });
      return reconnecting;
    },
    pid: child.pid!,
    pipe: startup.pipe,
    quarantined: startup.quarantined,
    suggestedBackup: startup.suggestedBackup,
    onEvent(listener: (event: DesktopEvent) => void) {
      eventListeners.add(listener);
      return () => {
        eventListeners.delete(listener);
      };
    },
    async stop(graceMs = 5000) {
      stopping = true;
      clientCleanup();
      eventListeners.clear();
      client.close();
      child.stdin.end();
      const timer = setTimeout(() => child.kill("SIGKILL"), graceMs);
      await exited;
      clearTimeout(timer);
    },
  };
}
