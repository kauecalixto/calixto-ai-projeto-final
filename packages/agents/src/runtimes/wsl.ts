import { execFile, spawn } from "node:child_process";
import type { ExecutionAdapter, RuntimeDetection, RuntimeInitOptions, RuntimeInstance } from "./adapter.ts";

export class WslRuntime implements ExecutionAdapter {
  readonly id = "wsl";
  readonly name = "Windows Subsystem for Linux (WSL)";
  readonly type = "wsl" as const;
  readonly capabilities = ["linux_kernel", "posix_signals", "package_managers", "isolated_fs"] as const;
  readonly limitations = ["windows_host_required", "hyperv_or_wsl2_dependency"] as const;

  async detect(): Promise<RuntimeDetection> {
    if (process.platform !== "win32") {
      return { available: false, details: { reason: "WSL is only available on Windows" } };
    }

    return new Promise((resolve) => {
      execFile("wsl.exe", ["--list", "--verbose"], { windowsHide: true, timeout: 5000 }, (err, stdout) => {
        if (err || !stdout) {
          resolve({ available: false, details: { error: err?.message ?? "WSL not found" } });
          return;
        }

        const lines = stdout.split("\n").filter((l) => l.trim().length > 0);
        const distros: string[] = [];
        let defaultDistro = "";

        for (const line of lines.slice(1)) {
          // Remove utf-16 null bytes if any
          const clean = line.replace(/\0/g, "").trim();
          if (!clean) continue;
          const isDefault = clean.startsWith("*");
          const parts = clean.replace(/^\*\s*/, "").split(/\s+/);
          const name = parts[0];
          if (name) {
            distros.push(name);
            if (isDefault) defaultDistro = name;
          }
        }

        resolve({
          available: distros.length > 0,
          details: {
            distros,
            defaultDistro: defaultDistro || (distros[0] ?? ""),
            rawOutput: stdout.slice(0, 200),
          },
        });
      });
    });
  }

  windowsToWslPath(winPath: string): string {
    const normalized = winPath.replace(/\\/g, "/");
    const match = normalized.match(/^([a-zA-Z]):\/(.*)$/);
    if (match) {
      const drive = match[1]!.toLowerCase();
      const rest = match[2];
      return `/mnt/${drive}/${rest}`;
    }
    return winPath;
  }

  async init(options: RuntimeInitOptions): Promise<RuntimeInstance> {
    const detection = await this.detect();
    if (!detection.available) {
      throw new Error(`WSL is not available: ${JSON.stringify(detection.details)}`);
    }

    const distro = options.distro || (detection.details?.defaultDistro as string);
    const args: string[] = [];
    if (distro) args.push("-d", distro);
    if (options.cwd) {
      args.push("--cd", this.windowsToWslPath(options.cwd));
    }

    const child = spawn("wsl.exe", args, {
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
