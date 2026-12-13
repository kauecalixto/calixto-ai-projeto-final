import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ForbiddenError, NotFoundError, ValidationError, type Context } from "@calixto/core";
import {
  MAX_LINE_BYTES, PROTOCOL_VERSION, helloParamsSchema, methods, requestSchema,
  type ErrorCode, type MethodName, type WireResponse,
} from "@calixto/protocol";
import { ZodError } from "zod";
import { handlers, type Services } from "./handlers.ts";
import { PortalBridge } from "./portal-bridge.ts";
import { LimitError, PtyManager, TerminalNotFoundError, TerminalStateError } from "./pty/manager.ts";

export interface AgentsDaemonOptions {
  readonly ctx: Context;
  /** Shared secret the client must present in its first message. */
  readonly token: string;
  readonly pipeName?: string;
  readonly maxLineBytes?: number;
  /** A peer that does not authenticate within this time is dropped. */
  readonly helloTimeoutMs?: number;
  /**
   * Hard cap on simultaneous connections (default 16). The pipe's DACL lets other local accounts open it,
   * so this bounds how many instances an unauthenticated peer can hold.
   */
  readonly maxConnections?: number;
  /**
   * Hard cap on buffered unsent bytes for a single connection (default 4 MiB).
   * Sockets exceeding this backlog are dropped to prevent memory exhaustion by slow clients.
   */
  readonly maxClientBacklogBytes?: number;
  readonly pty?: PtyManager;
  /** Diagnostics only. Never receives tokens or request parameters. */
  readonly log?: (message: string) => void;
}

export function randomPipeName(): string {
  const name = `calixto-${randomBytes(12).toString("hex")}`;
  return process.platform === "win32" ? `\\\\.\\pipe\\${name}` : join(tmpdir(), `${name}.sock`);
}

/** Métodos que só o app (token mestre) pode chamar; um agente (token de terminal) nunca. */
// agent.loop gasta a cota das chaves do usuário: só o app (a tela do Assistente) pode iniciá-lo ou cancelá-lo, não um terminal de agente.
const APP_ONLY_METHODS: ReadonlySet<string> = new Set(["portal.bridgeReply", "agent.loop", "agent.cancel"]);

const digest = (s: string) => createHash("sha256").update(s).digest();
const tokenMatches = (given: string, expected: string) => timingSafeEqual(digest(given), digest(expected));

export class AgentsDaemon {
  readonly #options: AgentsDaemonOptions;
  readonly #server: net.Server;
  readonly #sockets = new Set<net.Socket>();
  readonly #authenticatedSockets = new Set<net.Socket>();
  readonly #pty: PtyManager;
  readonly #portals: PortalBridge;
  /** Execuções de `agent.loop` em andamento, por "workspace:runId". */
  readonly #loops = new Map<string, AbortController>();
  readonly #maxClientBacklog: number;
  #pipeName: string | null = null;

  constructor(options: AgentsDaemonOptions) {
    if (options.token.length < 32) throw new Error("token must be at least 32 characters");
    this.#options = options;
    this.#server = net.createServer((socket) => this.#onConnection(socket));
    this.#server.maxConnections = options.maxConnections ?? 16;
    this.#pty = options.pty ?? new PtyManager();
    this.#portals = new PortalBridge((event) => this.#broadcast(event));
    this.#maxClientBacklog = options.maxClientBacklogBytes ?? 4 * 1024 * 1024;

    this.#pty.onEvent((event) => {
      this.#broadcast({
        v: PROTOCOL_VERSION,
        event: event.kind === "data" ? "terminal.data" : "terminal.exit",
        params:
          event.kind === "data"
            ? { id: event.id, workspaceId: event.workspaceId, data: event.data }
            : { id: event.id, workspaceId: event.workspaceId, exitCode: event.exitCode, signal: event.signal },
      });
    });
  }

  #broadcast(wireEvent: object): void {
    const line = `${JSON.stringify(wireEvent)}\n`;
    for (const socket of this.#authenticatedSockets) {
      if (socket.destroyed) {
        this.#authenticatedSockets.delete(socket);
        continue;
      }
      if (socket.writableLength > this.#maxClientBacklog) {
        this.#log("dropping slow client: backlog exceeded");
        socket.destroy();
        this.#authenticatedSockets.delete(socket);
        continue;
      }
      socket.write(line);
    }
  }

  get pty(): PtyManager {
    return this.#pty;
  }

  get pipeName(): string {
    if (!this.#pipeName) throw new Error("not listening");
    return this.#pipeName;
  }

  listen(): Promise<string> {
    const pipe = this.#options.pipeName ?? randomPipeName();
    return new Promise((resolve, reject) => {
      this.#server.once("error", reject);
      this.#server.listen(pipe, () => {
        this.#server.off("error", reject);
        this.#pipeName = pipe;
        this.#pty.setPipePath(pipe);
        resolve(pipe);
      });
    });
  }

  async close(): Promise<void> {
    for (const run of this.#loops.values()) run.abort(); // nenhuma execucao do agente sobrevive ao daemon
    this.#loops.clear();
    await this.#pty.killAll();
    for (const socket of this.#sockets) socket.destroy();
    this.#authenticatedSockets.clear();
    await new Promise<void>((resolve) => this.#server.close(() => resolve()));
  }

  #log(message: string): void {
    this.#options.log?.(message);
  }

  #onConnection(socket: net.Socket): void {
    this.#sockets.add(socket);
    const maxLine = this.#options.maxLineBytes ?? MAX_LINE_BYTES;
    let buffer: Buffer = Buffer.alloc(0);
    let authenticated = false;
    let viaTerminal = false; // authenticated with a terminal token, i.e. the CLI running inside an agent terminal

    const reply = (response: WireResponse) => {
      if (!socket.destroyed) socket.write(`${JSON.stringify(response)}\n`);
    };
    const fail = (id: string | number | null, code: ErrorCode, message: string) =>
      reply({ v: PROTOCOL_VERSION, id, ok: false, error: { code, message } });
    const reject = (id: string | number | null, code: ErrorCode, message: string) => {
      fail(id, code, message);
      socket.end();
      setTimeout(() => socket.destroy(), 200).unref();
    };

    const helloTimer = setTimeout(() => {
      if (!authenticated) {
        this.#log("dropping peer: no hello in time");
        socket.destroy();
      }
    }, this.#options.helloTimeoutMs ?? 3000);

    socket.on("close", () => {
      clearTimeout(helloTimer);
      this.#sockets.delete(socket);
      this.#authenticatedSockets.delete(socket);
    });
    socket.on("error", () => undefined);

    const handleLine = async (line: string) => {
      let json: unknown;
      try {
        json = JSON.parse(line);
      } catch {
        if (!authenticated) return reject(null, "UNAUTHENTICATED", "authentication required");
        return fail(null, "BAD_REQUEST", "invalid JSON");
      }
      const parsed = requestSchema.safeParse(json);
      if (!parsed.success) {
        if (!authenticated) return reject(null, "UNAUTHENTICATED", "authentication required");
        return fail(null, "BAD_REQUEST", "malformed request");
      }
      const { id, method, params } = parsed.data;

      if (!authenticated) {
        // The ONLY thing accepted from an unauthenticated peer is a valid hello.
        const hello = method === "hello" ? helloParamsSchema.safeParse(params) : null;
        if (!hello?.success) {
          this.#log("rejected unauthenticated peer");
          return reject(id, "UNAUTHENTICATED", "authentication required");
        }
        const masterAuth = tokenMatches(hello.data.token, this.#options.token);
        const terminalAuth = this.#pty.verifyToken(hello.data.token);
        if (!masterAuth && !terminalAuth) {
          this.#log("rejected unauthenticated peer");
          return reject(id, "UNAUTHENTICATED", "authentication required");
        }
        authenticated = true;
        viaTerminal = !masterAuth;
        this.#authenticatedSockets.add(socket);
        clearTimeout(helloTimer);
        return reply({ v: PROTOCOL_VERSION, id, ok: true, result: { protocol: PROTOCOL_VERSION, server: "agents" } });
      }

      if (!Object.hasOwn(methods, method)) return fail(id, "METHOD_NOT_FOUND", `unknown method: ${method}`);
      const name = method as MethodName;
      try {
        const validated = methods[name].params.parse(params ?? {});
        const handler = handlers[name] as (ctx: Context, p: unknown, s: Services) => unknown | Promise<unknown>;
        if (viaTerminal && APP_ONLY_METHODS.has(name)) throw new ForbiddenError("somente o app pode usar este método");
        const result = await handler(this.#options.ctx, validated, {
          pty: this.#pty,
          portals: this.#portals,
          loops: this.#loops,
          emit: (e) => this.#broadcast({ v: PROTOCOL_VERSION, ...e }),
        });
        reply({ v: PROTOCOL_VERSION, id, ok: true, result });
        // Changes made through the CLI (recruit, connect, dismiss...) must reach the open canvas, which only repaints on events.
        // The UI's own calls are not echoed back: it already knows what it just did.
        if (name === "notify.send") {
          const n = validated as { workspaceId: string; message: string; from?: string };
          this.#broadcast({
            v: PROTOCOL_VERSION,
            event: "user.notify",
            params: { workspaceId: n.workspaceId, message: n.message, ...(n.from ? { from: n.from } : {}) },
          });
        }
        if (viaTerminal && /^(node|connection|agent|terminal)\.(add|create|update|delete|kill)$/.test(name)) {
          const workspaceId = (validated as { workspaceId?: string }).workspaceId;
          if (workspaceId) this.#broadcast({ v: PROTOCOL_VERSION, event: "canvas.changed", params: { workspaceId, method: name } });
        }
      } catch (error) {
        const mapped = mapError(error);
        if (mapped.code === "INTERNAL") this.#log(`internal error in ${name}: ${error instanceof Error ? error.name : "unknown"}`);
        fail(id, mapped.code, mapped.message);
      }
    };

    socket.on("data", (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        const newline = buffer.indexOf(10);
        if (newline < 0) break;
        if (newline > maxLine) return reject(null, "BAD_REQUEST", "message too large");
        const line = buffer.subarray(0, newline).toString("utf8");
        buffer = buffer.subarray(newline + 1);
        if (line.length > 0) void handleLine(line);
        if (socket.destroyed) return;
      }
      if (buffer.length > maxLine) reject(null, "BAD_REQUEST", "message too large");
    });
  }
}

/** Error text from the server is safe to show a client: never a stack trace, path, or SQL. */
function mapError(error: unknown): { code: ErrorCode; message: string } {
  if (error instanceof LimitError) return { code: "LIMIT_EXCEEDED", message: error.message };
  if (error instanceof TerminalNotFoundError) return { code: "NOT_FOUND", message: error.message };
  if (error instanceof TerminalStateError) return { code: "VALIDATION", message: error.message };
  if (error instanceof ZodError) {
    const first = error.issues[0];
    const where = first && first.path.length > 0 ? ` (${first.path.join(".")})` : "";
    return { code: "INVALID_PARAMS", message: `invalid parameters${where}` };
  }
  if (error instanceof NotFoundError) return { code: "NOT_FOUND", message: error.message };
  if (error instanceof ForbiddenError) return { code: "FORBIDDEN", message: error.message };
  if (error instanceof ValidationError) return { code: "VALIDATION", message: error.message };
  return { code: "INTERNAL", message: "internal error" };
}
