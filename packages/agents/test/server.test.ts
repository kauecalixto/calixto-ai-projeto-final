import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import type { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { APP_STATE_KEYS as CORE_APP_STATE_KEYS, CONNECTION_KINDS as CORE_CONNECTION_KINDS, NODE_KINDS as CORE_NODE_KINDS, createContext, openDatabase } from "@calixto/core";
import { APP_STATE_KEYS, CONNECTION_KINDS, NODE_KINDS, PROTOCOL_VERSION } from "@calixto/protocol";
import { AgentsClient, AgentsError } from "@calixto/protocol/client";
import { AgentsDaemon, type AgentsDaemonOptions } from "../src/index.ts";

const token = () => randomBytes(32).toString("hex");

interface Running {
  daemon: AgentsDaemon;
  pipe: string;
  token: string;
  dbPath: string;
}
const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function start(options: Partial<Omit<AgentsDaemonOptions, "ctx">> = {}): Promise<Running> {
  const dir = mkdtempSync(join(tmpdir(), "calixto-agents-"));
  const dbPath = join(dir, "t.db");
  const db = openDatabase(dbPath);
  const secret = options.token ?? token();
  const daemon = new AgentsDaemon({ ctx: createContext(db), ...options, token: secret });
  const pipe = await daemon.listen();
  cleanups.push(async () => {
    await daemon.close();
    try {
      db.close();
    } catch {
      // already closed by the test
    }
    rmSync(dir, { recursive: true, force: true });
  });
  return { daemon, pipe, token: secret, dbPath };
}

async function connect(r: Running): Promise<AgentsClient> {
  const client = await AgentsClient.connect(r.pipe, r.token, { timeoutMs: 3000 });
  cleanups.push(() => client.close());
  return client;
}

/** Opens a raw socket (no handshake) and collects what the server sends until it closes. */
function raw(pipe: string, send: string | Buffer | null, waitMs = 600): Promise<{ received: string; closed: boolean }> {
  return new Promise((resolve) => {
    import("node:net").then(({ default: net }) => {
      const socket = net.connect(pipe);
      let received = "";
      let closed = false;
      socket.on("data", (d: Buffer) => (received += d.toString("utf8")));
      socket.on("close", () => (closed = true));
      socket.on("error", () => undefined);
      socket.on("connect", () => {
        if (send !== null) socket.write(send);
      });
      setTimeout(() => {
        socket.destroy();
        resolve({ received, closed });
      }, waitMs);
    });
  });
}

describe("T-03: only an authenticated peer gets anything", () => {
  it("accepts the right token", async () => {
    const r = await start();
    const c = await connect(r);
    expect(await c.request("ping", {})).toEqual({ pong: true });
  });

  it("rejects a wrong token and keeps serving good clients", async () => {
    const r = await start();
    await expect(AgentsClient.connect(r.pipe, token(), { timeoutMs: 2000 })).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    const good = await connect(r);
    expect(await good.request("ping", {})).toEqual({ pong: true });
  });

  it("refuses any method before hello, leaks no data, and hangs up", async () => {
    const r = await start();
    const good = await connect(r);
    await good.request("workspace.create", { name: "secret project" });
    const out = await raw(r.pipe, `${JSON.stringify({ v: PROTOCOL_VERSION, id: 1, method: "workspace.list", params: {} })}\n`);
    expect(out.received).toContain("UNAUTHENTICATED");
    expect(out.received).not.toContain("secret project");
    expect(out.closed).toBe(true);
  });

  it("hangs up on garbage before authentication", async () => {
    const r = await start();
    const out = await raw(r.pipe, "not json at all\n");
    expect(out.received).toContain("UNAUTHENTICATED");
    expect(out.closed).toBe(true);
  });

  it("a hello with the wrong token is rejected even when well-formed", async () => {
    const r = await start();
    const hello = JSON.stringify({ v: 1, id: 1, method: "hello", params: { token: "x".repeat(40) } });
    const out = await raw(r.pipe, `${hello}\n`);
    expect(out.received).toContain("UNAUTHENTICATED");
    expect(out.closed).toBe(true);
  });

  it("drops a peer that connects and says nothing", async () => {
    const r = await start({ helloTimeoutMs: 150 });
    const out = await raw(r.pipe, null, 700);
    expect(out.closed).toBe(true);
  });

  it("caps simultaneous connections so idle strangers cannot exhaust the pipe", async () => {
    const { default: net } = await import("node:net");
    const r = await start({ maxConnections: 3, helloTimeoutMs: 10_000 });
    const open = (): Promise<Socket> =>
      new Promise((resolve, reject) => {
        const s = net.connect(r.pipe);
        s.on("error", () => undefined);
        s.once("connect", () => resolve(s));
        s.once("error", reject);
      });
    const held = [await open(), await open(), await open()]; // idle, never authenticate, stay open
    cleanups.push(() => held.forEach((s) => s.destroy()));

    const extra = await open();
    const closedWithin = await new Promise<boolean>((resolve) => {
      extra.once("close", () => resolve(true));
      setTimeout(() => resolve(false), 1000);
    });
    extra.destroy();
    expect(closedWithin).toBe(true);
    expect(held.every((s) => !s.destroyed)).toBe(true); // the first three were not disturbed
  });

  it("pipe names are unpredictable and differ per server", async () => {
    const a = await start();
    const b = await start();
    expect(a.pipe).not.toBe(b.pipe);
    expect(a.pipe).toMatch(/calixto-[0-9a-f]{24}/);
  });

  it("refuses to start with a weak token", () => {
    const db = openDatabase(":memory:");
    expect(() => new AgentsDaemon({ ctx: createContext(db), token: "short" })).toThrow(/token/);
    db.close();
  });
});

describe("hostile or broken input after authentication", () => {
  it("an oversized message closes only that connection", async () => {
    const r = await start({ maxLineBytes: 1024 });
    const other = await connect(r);
    const bad = await connect(r);
    bad.rawSocket.write(Buffer.alloc(5000, 0x61)); // no newline, bigger than the cap
    await new Promise((res) => setTimeout(res, 400));
    await expect(bad.request("ping", {})).rejects.toBeInstanceOf(AgentsError);
    expect(await other.request("ping", {})).toEqual({ pong: true });
  });

  it("the CLIENT refuses to send an oversized request, so the connection survives it", async () => {
    const r = await start();
    const c = await connect(r);
    const ws = await c.request("workspace.create", { name: "alvo" });
    const huge = { blob: "x".repeat(2 * 1024 * 1024) };
    await expect(
      c.request("node.add", { workspaceId: ws.id, kind: "note", x: 0, y: 0, w: 1, h: 1, payload: huge }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST", message: "request too large" });
    expect(c.closed).toBe(false);
    expect(await c.request("ping", {})).toEqual({ pong: true });
    expect(await c.request("node.list", { workspaceId: ws.id })).toEqual([]); // nothing was stored
  });

  it("malformed JSON gets an error and the connection stays usable", async () => {
    const r = await start();
    const c = await connect(r);
    c.rawSocket.write("{broken\n");
    await new Promise((res) => setTimeout(res, 200));
    expect(await c.request("ping", {})).toEqual({ pong: true });
  });

  it("unknown methods, including prototype names, are METHOD_NOT_FOUND", async () => {
    const r = await start();
    const c = await connect(r);
    for (const name of ["nope", "__proto__", "constructor", "toString", "hello"]) {
      await expect(c.request(name as never, {} as never)).rejects.toMatchObject({ code: "METHOD_NOT_FOUND" });
    }
  });

  it("invalid parameters are INVALID_PARAMS and reveal no internals", async () => {
    const r = await start();
    const c = await connect(r);
    const bad = [
      c.request("workspace.create", { name: 5 } as never),
      c.request("workspace.create", { name: "ok", admin: true } as never),
      c.request("node.add", { workspaceId: "w", kind: "weird", x: 0, y: 0, w: 1, h: 1 } as never),
      c.request("workspace.setCamera", { workspaceId: "w", x: Infinity, y: 0, zoom: 1 } as never),
    ];
    for (const p of bad) {
      const error = await p.catch((e: AgentsError) => e);
      expect(error).toMatchObject({ code: "INVALID_PARAMS" });
      expect(String((error as Error).message)).not.toMatch(/\bat\b.*\.(ts|js)|node_modules|Error:/);
    }
  });

  it("an internal failure is reported as a generic INTERNAL error with no details", async () => {
    const dir = mkdtempSync(join(tmpdir(), "calixto-agents-"));
    const db = openDatabase(join(dir, "x.db"));
    const secret = token();
    const daemon = new AgentsDaemon({ ctx: createContext(db), token: secret });
    const pipe = await daemon.listen();
    const c = await AgentsClient.connect(pipe, secret, { timeoutMs: 3000 });
    cleanups.push(async () => {
      c.close();
      await daemon.close();
      rmSync(dir, { recursive: true, force: true });
    });
    db.close(); // the next call must blow up inside sqlite
    const error = await c.request("workspace.list", {}).catch((e: AgentsError) => e);
    expect(error).toMatchObject({ code: "INTERNAL", message: "internal error" });
  });
});

describe("the contract and core agree", () => {
  it("node and connection kinds are identical in protocol and core", () => {
    expect([...NODE_KINDS]).toEqual([...CORE_NODE_KINDS]);
    expect([...CONNECTION_KINDS]).toEqual([...CORE_CONNECTION_KINDS]);
    expect([...APP_STATE_KEYS]).toEqual([...CORE_APP_STATE_KEYS]);
  });
});

describe("workspace operations over the wire", () => {
  it("full round trip, isolation and error mapping", async () => {
    const r = await start();
    const c = await connect(r);
    const a = await c.request("workspace.create", { name: "  Alfa  " });
    const b = await c.request("workspace.create", { name: "Beta" });
    expect(a.name).toBe("Alfa");

    const n1 = await c.request("node.add", { workspaceId: a.id, kind: "agent", x: 1, y: 2, w: 100, h: 50, payload: { role: "dev" } });
    const n2 = await c.request("node.add", { workspaceId: a.id, kind: "note", x: 5, y: 5, w: 10, h: 10 });
    const nb = await c.request("node.add", { workspaceId: b.id, kind: "note", x: 0, y: 0, w: 10, h: 10 });
    const conn = await c.request("connection.create", { workspaceId: a.id, from: n1.id, to: n2.id, kind: "comm", directed: false });
    expect(conn.directed).toBe(false);

    await expect(c.request("connection.create", { workspaceId: a.id, from: n1.id, to: nb.id, kind: "comm" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(c.request("node.update", { workspaceId: b.id, nodeId: n1.id, patch: { x: 9 } })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(c.request("workspace.create", { name: "   " })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(c.request("workspace.get", { workspaceId: "missing" })).rejects.toMatchObject({ code: "NOT_FOUND" });

    const moved = await c.request("node.update", { workspaceId: a.id, nodeId: n1.id, patch: { x: 50, locked: true } });
    expect(moved).toMatchObject({ x: 50, y: 2, locked: true });
    await c.request("workspace.setCamera", { workspaceId: a.id, x: 3, y: 4, zoom: 2 });
    expect((await c.request("workspace.get", { workspaceId: a.id })).camera).toEqual({ x: 3, y: 4, zoom: 2 });

    const copy = await c.request("workspace.duplicate", { workspaceId: a.id });
    expect(await c.request("node.list", { workspaceId: copy.id })).toHaveLength(2);
    expect((await c.request("workspace.list", { query: "alf" })).map((w) => w.id).sort()).toEqual([a.id, copy.id].sort());
    await c.request("workspace.setArchived", { workspaceId: copy.id, archived: true });
    expect(await c.request("workspace.list", {})).toHaveLength(2);
    await c.request("workspace.delete", { workspaceId: copy.id });
    expect(await c.request("node.list", { workspaceId: b.id })).toHaveLength(1);
    expect((await c.request("workspace.storageUsage", { workspaceId: a.id })).nodes).toBe(2);
    await c.request("connection.delete", { workspaceId: a.id, connectionId: conn.id });
    expect(await c.request("connection.list", { workspaceId: a.id })).toHaveLength(0);
  });

  it("app state: active workspace is saved, validated, and resolved with fallbacks", async () => {
    const r = await start();
    const c = await connect(r);
    expect(await c.request("appState.resolveActiveWorkspace", {})).toEqual({ workspaceId: null });
    const a = await c.request("workspace.create", { name: "A" });
    const b = await c.request("workspace.create", { name: "B" });
    expect(await c.request("appState.resolveActiveWorkspace", {})).toEqual({ workspaceId: a.id });
    await c.request("appState.set", { key: "activeWorkspaceId", value: b.id });
    expect(await c.request("appState.get", { key: "activeWorkspaceId" })).toEqual({ value: b.id });
    expect(await c.request("appState.resolveActiveWorkspace", {})).toEqual({ workspaceId: b.id });
    await expect(c.request("appState.set", { key: "activeWorkspaceId", value: "ghost" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(c.request("appState.set", { key: "theme" as never, value: "dark" })).rejects.toMatchObject({ code: "INVALID_PARAMS" });
    await c.request("workspace.delete", { workspaceId: b.id });
    expect(await c.request("appState.resolveActiveWorkspace", {})).toEqual({ workspaceId: a.id });
  });

  it("a client that vanishes abruptly does not hurt the daemon or lose data", async () => {
    const r = await start();
    const first = await AgentsClient.connect(r.pipe, r.token, { timeoutMs: 3000 });
    const ws = await first.request("workspace.create", { name: "sobrevive" });
    first.rawSocket.destroy();
    const second = await connect(r);
    expect((await second.request("workspace.get", { workspaceId: ws.id })).name).toBe("sobrevive");
  });
});
