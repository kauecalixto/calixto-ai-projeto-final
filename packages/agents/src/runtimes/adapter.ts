export interface RuntimeInitOptions {
  readonly workspaceId: string;
  readonly cwd?: string;
  readonly env?: Record<string, string>;
  readonly cols?: number;
  readonly rows?: number;
  readonly command?: string;
  readonly args?: string[];
  readonly distro?: string; // For WSL
  readonly sessionName?: string; // For tmux
  readonly containerImage?: string; // For Docker
  readonly host?: string; // For SSH
  readonly port?: number;
  readonly username?: string;
}

export interface RuntimeInstance {
  readonly pid: number;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(signal?: number | string): Promise<void>;
  onData(cb: (chunk: string) => void): () => void;
  onExit(cb: (code: number | null, signal: string | null) => void): () => void;
}

export interface RuntimeDetection {
  readonly available: boolean;
  readonly version?: string;
  readonly details?: Record<string, unknown>;
}

export interface ExecutionAdapter {
  readonly id: string;
  readonly name: string;
  readonly type: "local" | "wsl" | "tmux" | "docker" | "ssh" | "custom";
  readonly capabilities: readonly string[];
  readonly limitations: readonly string[];
  detect(): Promise<RuntimeDetection>;
  init(options: RuntimeInitOptions): Promise<RuntimeInstance>;
}
