import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import type { ExecutionAdapter, RuntimeDetection, RuntimeInitOptions, RuntimeInstance } from "./adapter.ts";

function taskkillTree(pid: number): Promise<void> {
  return new Promise((resolve) => {
    if (process.platform === "win32") {
      execFile("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true }, () => resolve());
    } else {
      try {
        process.kill(-pid, "SIGKILL");
      } catch {
        try {
          process.kill(pid, "SIGKILL");
        } catch {}
      }
      resolve();
    }
  });
}

export class LocalRuntime implements ExecutionAdapter {
  readonly id = "local";
  readonly name = "Local Environment (Windows ConPTY / Shell)";
  readonly type = "local" as const;
  readonly capabilities = ["pty", "signals", "env", "cwd", "subprocesses", "resource_limits"] as const;
  readonly limitations = ["host_bound", "no_network_isolation"] as const;

  async detect(): Promise<RuntimeDetection> {
    const isWindows = process.platform === "win32";
    const powershell = isWindows
      ? existsSync("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe") || existsSync("C:\\Windows\\System32\\cmd.exe")
      : ["/bin/zsh", "/bin/bash", "/usr/bin/bash", "/bin/sh"].some((shell) => existsSync(shell));
    return {
      available: true,
      version: process.version,
      details: {
        platform: process.platform,
        arch: process.arch,
        shellAvailable: powershell,
      },
    };
  }

  async init(options: RuntimeInitOptions): Promise<RuntimeInstance> {
    const cwd = options.cwd && existsSync(options.cwd) ? options.cwd : homedir();
    const command = options.command ?? (process.platform === "win32" ? "powershell.exe" : "bash");
    const args = options.args ?? (process.platform === "win32" ? ["-NoLogo"] : []);

    const env = { ...process.env, ...(options.env ?? {}) };

    const child = spawn(command, args, {
      cwd,
      env,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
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
      resize(_cols: number, _rows: number): void {
        // Standard child process doesn't support pty resize without node-pty
      },
      async kill(): Promise<void> {
        if (child.pid) await taskkillTree(child.pid);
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
