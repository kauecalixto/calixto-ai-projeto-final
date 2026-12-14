import type { ExecutionAdapter, RuntimeDetection } from "./adapter.ts";
import { LocalRuntime } from "./local.ts";
import { WslRuntime } from "./wsl.ts";
import { TmuxRuntime } from "./tmux.ts";
import { DockerRuntime } from "./docker.ts";
import { SshRuntime } from "./ssh.ts";

export class RuntimeRegistry {
  readonly #adapters = new Map<string, ExecutionAdapter>();

  constructor() {
    this.register(new LocalRuntime());
    this.register(new WslRuntime());
    this.register(new TmuxRuntime());
    this.register(new DockerRuntime());
    this.register(new SshRuntime());
  }

  register(adapter: ExecutionAdapter): void {
    this.#adapters.set(adapter.id, adapter);
  }

  get(id: string): ExecutionAdapter | undefined {
    return this.#adapters.get(id);
  }

  async list(): Promise<Array<{
    id: string;
    name: string;
    type: string;
    available: boolean;
    description: string;
    capabilities: readonly string[];
    limitations: readonly string[];
  }>> {
    const results = [];
    for (const adapter of this.#adapters.values()) {
      let available = false;
      try {
        const detection = await adapter.detect();
        available = detection.available;
      } catch {
        available = false;
      }
      results.push({
        id: adapter.id,
        name: adapter.name,
        type: adapter.type,
        available,
        description: `${adapter.name} (${adapter.capabilities.join(", ")})`,
        capabilities: adapter.capabilities,
        limitations: adapter.limitations,
      });
    }
    return results;
  }

  async detect(id: string): Promise<RuntimeDetection & { runtime: string }> {
    const adapter = this.#adapters.get(id);
    if (!adapter) {
      return { runtime: id, available: false, details: { error: `Runtime '${id}' not registered.` } };
    }
    const det = await adapter.detect();
    return { runtime: id, ...det };
  }
}

export const defaultRuntimeRegistry = new RuntimeRegistry();
