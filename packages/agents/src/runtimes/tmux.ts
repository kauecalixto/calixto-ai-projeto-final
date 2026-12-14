import { execFile, spawn } from "node:child_process";
import type { ExecutionAdapter, RuntimeDetection, RuntimeInitOptions, RuntimeInstance } from "./adapter.ts";

export class TmuxRuntime implements ExecutionAdapter {
  readonly id = "tmux";
  readonly name = "Persistent Terminal Sessions (tmux)";
  readonly type = "tmux" as const;
  readonly capabilities = ["persistence", "detach_reattach", "multiple_windows", "survives_disconnect"] as const;
  readonly limitations = ["posix_only_or_wsl", "requires_tmux_binary"] as const;

  async detect(): Promise<RuntimeDetection> {
    return new Promise((resolve) => {
      execFile("tmux", ["-V"], { windowsHide: true, timeout: 3000 }, (err, stdout) => {
        if (!err && stdout) {
          resolve({ available: true, version: stdout.trim() });
          return;
        }

        // Check if tmux exists inside WSL
        if (process.platform === "win32") {
          execFile("wsl.exe", ["tmux", "-V"], { windowsHide: true, timeout: 4000 }, (wslErr, wslStdout) => {
            if (!wslErr && wslStdout) {
              resolve({
                available: true,
                version: wslStdout.trim(),
                details: { runningInWsl: true },
              });
              return;
            }
            resolve({ available: false, details: { error: "tmux binary not found" } });
          });
          return;
        }

        resolve({ available: false, details: { error: "tmux binary not found" } });
      });
    });
  }

  async listSessions(): Promise<string[]> {
    return new Promise((resolve) => {
      execFile("tmux", ["list-sessions", "-F", "#{session_name}"], { windowsHide: true }, (err, stdout) => {
        if (err || !stdout) {
          resolve([]);
          return;
        }
        resolve(stdout.split("\n").map((s) => s.trim()).filter(Boolean));
      });
    });
  }

  async init(options: RuntimeInitOptions): Promise<RuntimeInstance> {
    const sessionName = options.sessionName ?? `oc_${Date.now()}`;
    const child = spawn("tmux", ["new-session", "-A", "-s", sessionName], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      env: { ...process.env, ...(options.env ?? {}) },
    });

    const dataListeners = new Set<(chunk: string) => void>();
    const exitListeners = new Set<(code: number | null, signal: string | null) => void>();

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
        // Kill the tmux session completely
        execFile("tmux", ["kill-session", "-t", sessionName], { windowsHide: true }, () => {});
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
