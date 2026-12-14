import net from "node:net";
import {
  ERROR_CODES, MAX_LINE_BYTES, PROTOCOL_VERSION, eventSchemas, helloResultSchema, methods, responseSchema,
  type ErrorCode, type EventName, type MethodName, type MethodParams, type MethodResult, type WireEvent,
} from "./schemas.ts";

/**
 * Métodos que esperam um modelo de IA responder (várias chamadas em sequência) e por isso levam bem mais que os 10-15 s
 * das demais requisições. Têm teto próprio; o resto do protocolo continua com o tempo curto.
 */
// Map (e não objeto): um método como "__proto__" ou "constructor" não pode achar uma chave herdada de Object.prototype (daria timeout NaN).
const LONG_RUNNING_MS = new Map<string, number>([["agent.loop", 300_000]]);

export class AgentsError extends Error {
  readonly code: ErrorCode | "CONNECTION_CLOSED" | "TIMEOUT";
  constructor(code: AgentsError["code"], message: string) {
    super(message);
    this.name = "AgentsError";
    this.code = code;
  }
}

interface Pending {
  resolve(value: unknown): void;
  reject(error: Error): void;
  timer: NodeJS.Timeout;
}

/** Node-side client. Results are re-validated against the contract before they reach the caller. */
export class AgentsClient {
  readonly #socket: net.Socket;
  readonly #pending = new Map<number, Pending>();
  readonly #eventListeners = new Set<(event: WireEvent) => void>();
  readonly #timeoutMs: number;
  #nextId = 1;
  #buffer: Buffer = Buffer.alloc(0);
  #closed = false;

  private constructor(socket: net.Socket, timeoutMs: number) {
    this.#socket = socket;
    this.#timeoutMs = timeoutMs;
    // No encoding is set on the socket, so chunks are always Buffers.
    socket.on("data", (chunk: Buffer) => this.#onData(chunk));
    socket.on("close", () => this.#failAll(new AgentsError("CONNECTION_CLOSED", "connection closed")));
    socket.on("error", () => undefined); // surfaced through "close" and rejected requests
  }

  static async connect(pipe: string, token: string, options: { timeoutMs?: number; clientName?: string } = {}): Promise<AgentsClient> {
    const timeoutMs = options.timeoutMs ?? 10_000;
    const socket = await new Promise<net.Socket>((resolve, reject) => {
      const s = net.connect(pipe);
      s.once("connect", () => resolve(s));
      s.once("error", reject);
    });
    const client = new AgentsClient(socket, timeoutMs);
    try {
      const hello = await client.#send("hello", { token, ...(options.clientName ? { clientName: options.clientName } : {}) });
      helloResultSchema.parse(hello);
    } catch (error) {
      socket.destroy();
      throw error;
    }
    return client;
  }

  async request<M extends MethodName>(method: M, params: MethodParams<M>): Promise<MethodResult<M>> {
    const raw = await this.#send(method, params, Math.max(this.#timeoutMs, LONG_RUNNING_MS.get(method) ?? 0));
    return methods[method].result.parse(raw) as MethodResult<M>;
  }

  onEvent(listener: (event: WireEvent) => void): () => void {
    this.#eventListeners.add(listener);
    return () => this.#eventListeners.delete(listener);
  }

  /** True once the connection is gone for any reason. A closed client never recovers; make a new one. */
  get closed(): boolean {
    return this.#closed || this.#socket.destroyed;
  }

  close(): void {
    this.#socket.destroy();
  }

  /** Sends bytes as-is. Only for tests that need to speak the protocol badly on purpose. */
  get rawSocket(): net.Socket {
    return this.#socket;
  }

  #send(method: string, params: unknown, timeoutMs: number = this.#timeoutMs): Promise<unknown> {
    if (this.#closed) return Promise.reject(new AgentsError("CONNECTION_CLOSED", "connection closed"));
    const id = this.#nextId++;
    const line = `${JSON.stringify({ v: PROTOCOL_VERSION, id, method, params })}\n`;
    // The daemon hangs up on a peer that sends more than MAX_LINE_BYTES. Never let a caller (who may be relaying
    // untrusted data) trigger that: refuse here and keep the connection healthy.
    if (Buffer.byteLength(line) > MAX_LINE_BYTES) {
      return Promise.reject(new AgentsError("BAD_REQUEST", "request too large"));
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new AgentsError("TIMEOUT", `${method} timed out after ${timeoutMs} ms`));
      }, timeoutMs);
      this.#pending.set(id, { resolve, reject, timer });
      this.#socket.write(line);
    });
  }

  #onData(chunk: Buffer): void {
    this.#buffer = Buffer.concat([this.#buffer, chunk]);
    for (;;) {
      const newline = this.#buffer.indexOf(10);
      if (newline < 0) break;
      const line = this.#buffer.subarray(0, newline).toString("utf8");
      this.#buffer = this.#buffer.subarray(newline + 1);
      this.#handleLine(line);
    }
    if (this.#buffer.length > MAX_LINE_BYTES) this.#socket.destroy();
  }

  #handleLine(line: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== "object") return;

    if ("event" in parsed && typeof (parsed as { event: unknown }).event === "string") {
      const evObj = parsed as { v: unknown; event: string; params: unknown };
      if (evObj.v !== PROTOCOL_VERSION) return;
      if (!Object.hasOwn(eventSchemas, evObj.event)) return;
      const evName = evObj.event as EventName;
      const val = eventSchemas[evName].safeParse(evObj.params);
      if (!val.success) return;
      const wireEvent = { v: PROTOCOL_VERSION, event: evName, params: val.data } as WireEvent;
      for (const listener of this.#eventListeners) {
        try {
          listener(wireEvent);
        } catch {
          // ignore broken listener
        }
      }
      return;
    }

    let response;
    try {
      response = responseSchema.parse(parsed);
    } catch {
      return;
    }
    if (typeof response.id !== "number") return;
    const pending = this.#pending.get(response.id);
    if (!pending) return;
    this.#pending.delete(response.id);
    clearTimeout(pending.timer);
    if (response.ok) pending.resolve(response.result);
    else {
      const code = (ERROR_CODES as readonly string[]).includes(response.error.code) ? response.error.code : "INTERNAL";
      pending.reject(new AgentsError(code, response.error.message));
    }
  }

  #failAll(error: Error): void {
    this.#closed = true;
    for (const [id, p] of this.#pending) {
      clearTimeout(p.timer);
      p.reject(error);
      this.#pending.delete(id);
    }
  }
}
