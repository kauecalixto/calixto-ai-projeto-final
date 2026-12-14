import { execFile, spawn } from "node:child_process";
import type { ExecutionAdapter, RuntimeDetection, RuntimeInitOptions, RuntimeInstance } from "./adapter.ts";

export class SshRuntime implements ExecutionAdapter {
  readonly id = "ssh";
  readonly name = "Remote SSH Terminal";
  readonly type = "ssh" as const;
  readonly capabilities = ["remote_execution", "cross_platform", "encrypted_transport"] as const;
  readonly limitations = ["network_latency", "remote_dependency", "credential_lifecycle"] as const;

  async detect(): Promise<RuntimeDetection> {
    return new Promise((resolve) => {
      execFile("ssh", ["-V"], { windowsHide: true, timeout: 3000 }, (err, _stdout, stderr) => {
        const out = stderr || _stdout;
        if (!err && out) {
          resolve({ available: true, version: out.trim() });
          return;
        }
        resolve({ available: false, details: { error: err?.message ?? "OpenSSH client not found" } });
      });
    });
  }

  async init(options: RuntimeInitOptions): Promise<RuntimeInstance> {
    if (!options.host) {
      throw new Error("SSH runtime requires 'host' option.");
    }

    const host = options.host;
    const port = options.port ?? 22;
    const user = options.username ? `${options.username}@` : "";
    const target = `${user}${host}`;

    const args = ["-p", String(port), "-tt", target];
    if (options.command) {
      args.push(options.command);
    }

    const child = spawn("ssh", args, {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });

    const dataListeners = new Set<(chunk: string) => void>();
    const exitListeners = new Set<(code: number | null, signal: string | null) => void>();

    // Emit initial indicator that this terminal is remote
    setTimeout(() => {
      for (const listener of dataListeners) {
        listener(`\r\n[Calixto AI: Conectado a sessão remota SSH em ${target}:${port}]\r\n`);
      }
    }, 100);

    child.stdout?.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      for (const listener of dataListeners) listener(text);
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      for (const listener of dataListeners) listener(text);
    });

    child.on("exit", (code, signal) => {
      for (const listener of exitListeners) listener(code, signal);
    });

    return {
      pid: child.pid ?? 0,
      write(data: string): void {
        if (child.stdin?.writable) child.stdin.write(data);
      },
      resize(_cols: number, _rows: number): void {},
      async kill(): Promise<void> {
        try {
          child.kill("SIGKILL");
        } catch {}
      },
      onData(cb: (chunk: string) => void): () => void {
        dataListeners.add(cb);
        return () => dataListeners.delete(cb);
      },
      onExit(cb: (code: number | null, signal: string | null) => void): () => void {
        exitListeners.add(cb);
        return () => exitListeners.delete(cb);
      },
    };
  }
}
