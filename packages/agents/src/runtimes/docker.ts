import { execFile, spawn } from "node:child_process";
import type { ExecutionAdapter, RuntimeDetection, RuntimeInitOptions, RuntimeInstance } from "./adapter.ts";

export class DockerRuntime implements ExecutionAdapter {
  readonly id = "docker";
  readonly name = "Isolated Containers (Docker)";
  readonly type = "docker" as const;
  readonly capabilities = ["cgroups_isolation", "resource_limits", "filesystem_sandbox", "network_namespaces"] as const;
  readonly limitations = ["requires_docker_daemon", "root_or_docker_group", "volume_permission_mapping"] as const;

  async detect(): Promise<RuntimeDetection> {
    return new Promise((resolve) => {
      execFile("docker", ["info", "--format", "{{.ServerVersion}}"], { windowsHide: true, timeout: 5000 }, (err, stdout) => {
        if (!err && stdout) {
          resolve({ available: true, version: stdout.trim() });
          return;
        }
        resolve({ available: false, details: { error: err?.message ?? "Docker daemon not running or not found" } });
      });
    });
  }

  async init(options: RuntimeInitOptions): Promise<RuntimeInstance> {
    const image = options.containerImage ?? "alpine:latest";
    const containerName = `oc_container_${Date.now()}`;

    const args = [
      "run",
      "-i",
      "--rm",
      "--name",
      containerName,
      // Resource limits
      "--cpus=2.0",
      "--memory=1024m",
    ];

    if (options.cwd) {
      args.push("-w", "/workspace", "-v", `${options.cwd}:/workspace:rw`);
    }

    if (options.env) {
      for (const [k, v] of Object.entries(options.env)) {
        args.push("-e", `${k}=${v}`);
      }
    }

    args.push(image, options.command ?? "sh");

    const child = spawn("docker", args, {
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
      resize(_cols: number, _rows: number): void {},
      async kill(): Promise<void> {
        execFile("docker", ["rm", "-f", containerName], { windowsHide: true }, () => {});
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
