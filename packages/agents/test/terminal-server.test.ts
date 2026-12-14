import { execSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import net, { type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createContext, openDatabase } from "@calixto/core";
import { PROTOCOL_VERSION, type WireEvent } from "@calixto/protocol";
import { AgentsClient, AgentsError } from "@calixto/protocol/client";
import { AgentsDaemon, type AgentsDaemonOptions } from "../src/server.ts";
import { PtyManager } from "../src/pty/manager.ts";
import { truncateScrollback } from "../src/handlers.ts";

const token = () => randomBytes(32).toString("hex");

interface Running {
  daemon: AgentsDaemon;
  pipe: string;
  token: string;
  dbPath: string;
  pty: PtyManager;
}

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function waitFor(predicate: () => boolean, ms: number, label: string): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < ms) {
    if (predicate()) return;
    await sleep(25);
  }
  throw new Error(`timed out waiting for: ${label}`);
}

const plain = (s: string) => s.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007]*\u0007/g, "");

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function start(options: Partial<Omit<AgentsDaemonOptions, "ctx">> = {}): Promise<Running> {
  const dir = mkdtempSync(join(tmpdir(), "calixto-term-server-"));
  const dbPath = join(dir, "t.db");
  const db = openDatabase(dbPath);
  const secret = options.token ?? token();
  const pty = options.pty ?? new PtyManager({ flushMs: 16 });
  const daemon = new AgentsDaemon({ ctx: createContext(db), pty, ...options, token: secret });
  const pipe = await daemon.listen();
  cleanups.push(async () => {
    await daemon.close();
    try {
      db.close();
    } catch {
      // already closed
    }
    rmSync(dir, { recursive: true, force: true });
  });
  return { daemon, pipe, token: secret, dbPath, pty };
}

async function connect(r: Running): Promise<AgentsClient> {
  const client = await AgentsClient.connect(r.pipe, r.token, { timeoutMs: 10_000 });
  cleanups.push(() => client.close());
  return client;
}

describe("terminals exposed over the named pipe", () => {
  it("CRUD and events round-trip over the network", async () => {
    const r = await start();
    const client = await connect(r);
    const ws = await client.request("workspace.create", { name: "ws1" });

    const events: WireEvent[] = [];
    client.onEvent((e) => events.push(e));

    const t = await client.request("terminal.create", { workspaceId: ws.id, shell: "cmd", cols: 80, rows: 24 });
    expect(t).toMatchObject({ workspaceId: ws.id, shell: "cmd", state: "running", cols: 80, rows: 24, exitCode: null });
    expect(alive(t.pid)).toBe(true);

    const list1 = await client.request("terminal.list", { workspaceId: ws.id });
    expect(list1).toHaveLength(1);
    expect(list1[0]!.id).toBe(t.id);

    await client.request("terminal.resize", { workspaceId: ws.id, terminalId: t.id, cols: 90, rows: 30 });
    const list2 = await client.request("terminal.list", { workspaceId: ws.id });
    expect(list2[0]!.cols).toBe(90);
    expect(list2[0]!.rows).toBe(30);

    await client.request("terminal.write", { workspaceId: ws.id, terminalId: t.id, data: "echo hello-net-term\r" });

    await waitFor(
      () =>
        events.some(
          (e) => e.event === "terminal.data" && e.params.id === t.id && plain(e.params.data).includes("hello-net-term"),
        ),
      15_000,
      "terminal.data with command output",
    );

    const scroll = await client.request("terminal.scrollback", { workspaceId: ws.id, terminalId: t.id });
    expect(plain(scroll.data)).toContain("hello-net-term");
    expect(scroll.truncated).toBe(false);

    await client.request("terminal.write", { workspaceId: ws.id, terminalId: t.id, data: "exit 9\r" });

    await waitFor(
      () => events.some((e) => e.event === "terminal.exit" && e.params.id === t.id && e.params.exitCode === 9),
      15_000,
      "terminal.exit event",
    );

    const list3 = await client.request("terminal.list", { workspaceId: ws.id });
    expect(list3[0]!).toMatchObject({ state: "exited", exitCode: 9 });

    // Writing to an exited terminal fails with VALIDATION
    await expect(client.request("terminal.write", { workspaceId: ws.id, terminalId: t.id, data: "x" })).rejects.toThrow(
      expect.objectContaining({ code: "VALIDATION" }),
    );

    // Killing removes the terminal
    await client.request("terminal.kill", { workspaceId: ws.id, terminalId: t.id });
    const list4 = await client.request("terminal.list", { workspaceId: ws.id });
    expect(list4).toEqual([]);
  });

  it("workspace isolation: another workspace sees NOT_FOUND and cannot write or kill", async () => {
    const r = await start();
    const client = await connect(r);
    const ws1 = await client.request("workspace.create", { name: "ws1" });
    const ws2 = await client.request("workspace.create", { name: "ws2" });

    const t = await client.request("terminal.create", { workspaceId: ws1.id });

    expect(await client.request("terminal.list", { workspaceId: ws2.id })).toEqual([]);

    await expect(
      client.request("terminal.write", { workspaceId: ws2.id, terminalId: t.id, data: "echo fail\r" }),
    ).rejects.toThrow(expect.objectContaining({ code: "NOT_FOUND" }));

    await expect(
      client.request("terminal.resize", { workspaceId: ws2.id, terminalId: t.id, cols: 90, rows: 30 }),
    ).rejects.toThrow(expect.objectContaining({ code: "NOT_FOUND" }));

    await expect(client.request("terminal.scrollback", { workspaceId: ws2.id, terminalId: t.id })).rejects.toThrow(
      expect.objectContaining({ code: "NOT_FOUND" }),
    );

    await expect(client.request("terminal.kill", { workspaceId: ws2.id, terminalId: t.id })).rejects.toThrow(
      expect.objectContaining({ code: "NOT_FOUND" }),
    );

    expect(alive(t.pid)).toBe(true);
  });

  it("maps LimitError to LIMIT_EXCEEDED and enforces limits over the wire", async () => {
    const pty = new PtyManager({ maxSessions: 2, maxPerWorkspace: 1 });
    const r = await start({ pty });
    const client = await connect(r);
    const ws1 = await client.request("workspace.create", { name: "ws1" });
    const ws2 = await client.request("workspace.create", { name: "ws2" });
    const ws3 = await client.request("workspace.create", { name: "ws3" });

    const t1 = await client.request("terminal.create", { workspaceId: ws1.id });
    expect(t1.state).toBe("running");

    // 2nd terminal in same workspace violates maxPerWorkspace
    await expect(client.request("terminal.create", { workspaceId: ws1.id })).rejects.toThrow(
      expect.objectContaining({ code: "LIMIT_EXCEEDED" }),
    );

    // 2nd terminal globally in ws2 succeeds
    const t2 = await client.request("terminal.create", { workspaceId: ws2.id });
    expect(t2.state).toBe("running");

    // 3rd terminal violates maxSessions
    await expect(client.request("terminal.create", { workspaceId: ws3.id })).rejects.toThrow(
      expect.objectContaining({ code: "LIMIT_EXCEEDED" }),
    );
  });

  it("unauthenticated socket receives NO events before hello", async () => {
    const r = await start();
    const authedClient = await connect(r);
    const ws = await authedClient.request("workspace.create", { name: "ws" });

    // Open raw socket and don't authenticate
    let rawReceived = "";
    const rawSocket = net.connect(r.pipe);
    cleanups.push(() => { rawSocket.destroy(); });
    rawSocket.on("data", (d: Buffer) => {
      rawReceived += d.toString("utf8");
    });

    await sleep(50);

    const t = await authedClient.request("terminal.create", { workspaceId: ws.id });
    await authedClient.request("terminal.write", { workspaceId: ws.id, terminalId: t.id, data: "echo secret-token\r" });
    await sleep(200);

    expect(rawReceived).not.toContain("secret-token");
    expect(rawReceived).not.toContain("terminal.data");
    expect(rawReceived).not.toContain("terminal.exit");
  });

  it("drops a slow client whose socket backlog exceeds the cap", async () => {
    // The cap must be far below what the burst queues for the slow client but far above what a healthy client can have in flight.
    // With 200 bytes (smaller than ONE event line) a healthy client was dropped whenever the event loop lagged for a tick,
    // and under CPU load the slow client was sometimes not dropped within 10 s (3 of 6 runs failed under load).
    const r = await start({ maxClientBacklogBytes: 48 * 1024 });
    const fastClient = await connect(r);
    const slowClient = await connect(r);

    // Pause the slow client's raw socket so it stops reading from the pipe
    slowClient.rawSocket.pause();

    const ws = await fastClient.request("workspace.create", { name: "ws" });
    const t = await fastClient.request("terminal.create", { workspaceId: ws.id });

    // The server checks a client's backlog only when a NEW event is broadcast. Under CPU load the output of one big burst can
    // arrive in a few chunks and then nothing is left to trigger the check, so the burst is split in several moderate ones.
    // Unix sockets buffer far more in the kernel than a Windows pipe, so on macOS/Linux each burst is larger.
    const burst = process.platform === "win32" ? "for /L %i in (1,1,400) do @echo " + "X".repeat(300) + "\r" : "for i in $(seq 1 3000); do echo " + "X".repeat(300) + "; done\r";
    for (let i = 0; i < 8; i++) {
      await fastClient.request("terminal.write", { workspaceId: ws.id, terminalId: t.id, data: burst });
      await sleep(250);
    }

    // Resuming consumption reveals the server already destroyed the connection
    await sleep(200);
    slowClient.rawSocket.resume();
    await waitFor(() => slowClient.closed, 10_000, "slow client dropped");
    expect(fastClient.closed).toBe(false); // fast client remains healthy
  });

  it("truncates large scrollback safely to avoid exceeding MAX_LINE_BYTES", async () => {
    const r = await start();
    const client = await connect(r);
    const ws = await client.request("workspace.create", { name: "ws" });

    // Unit test of truncation logic: 200,000 ESC characters would escape to > 1.2 MiB in JSON
    const huge = "\u001b".repeat(200_000);
    const truncated = truncateScrollback(huge);
    expect(truncated.truncated).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(truncated.data), "utf8")).toBeLessThanOrEqual(700 * 1024);

    // Wire test: normal scrollback does not truncate and stays healthy
    const t = await client.request("terminal.create", { workspaceId: ws.id });
    await client.request("terminal.write", { workspaceId: ws.id, terminalId: t.id, data: "echo hello-scroll\r" });
    await waitFor(() => plain(r.pty.scrollback(ws.id, t.id)).includes("hello-scroll"), 10_000, "scrollback populated");
    const scroll = await client.request("terminal.scrollback", { workspaceId: ws.id, terminalId: t.id });
    expect(typeof scroll.data).toBe("string");
    expect(scroll.truncated).toBe(false);
    expect(client.closed).toBe(false);

    // Over the wire with huge scrollback (> 1.2 MiB escaped): must return truncated: true
    const origScroll = r.pty.scrollback.bind(r.pty);
    r.pty.scrollback = () => "\u001b".repeat(200_000);
    try {
      const hugeScroll = await client.request("terminal.scrollback", { workspaceId: ws.id, terminalId: t.id });
      expect(hugeScroll.truncated).toBe(true);
      expect(Buffer.byteLength(JSON.stringify(hugeScroll.data), "utf8")).toBeLessThanOrEqual(700 * 1024);
      expect(client.closed).toBe(false);
    } finally {
      r.pty.scrollback = origScroll;
    }
  });

  it("workspace.delete terminates running terminals in that workspace", async () => {
    const r = await start();
    const client = await connect(r);
    const ws = await client.request("workspace.create", { name: "ws" });
    const t = await client.request("terminal.create", { workspaceId: ws.id });
    expect(alive(t.pid)).toBe(true);

    await client.request("workspace.delete", { workspaceId: ws.id });

    await waitFor(() => !alive(t.pid), 10_000, "terminal process to terminate after workspace.delete");
  });

  it("AC-004.1 runs terminals in parallel and delivers output only to matching terminal", async () => {
    const r = await start();
    const client = await connect(r);
    const ws = await client.request("workspace.create", { name: "ws" });

    const events: WireEvent[] = [];
    client.onEvent((e) => events.push(e));

    const count = 5;
    const terminals = await Promise.all(
      Array.from({ length: count }, () => client.request("terminal.create", { workspaceId: ws.id })),
    );

    // Write a unique marker to each
    await Promise.all(
      terminals.map((t, i) =>
        client.request("terminal.write", {
          workspaceId: ws.id,
          terminalId: t.id,
          data: `echo marker-${i}-${t.id}\r`,
        }),
      ),
    );

    // Wait for all markers to arrive
    for (let i = 0; i < count; i++) {
      const t = terminals[i]!;
      await waitFor(
        () =>
          events.some(
            (e) => e.event === "terminal.data" && e.params.id === t.id && plain(e.params.data).includes(`marker-${i}-${t.id}`),
          ),
        15_000,
        `marker-${i}`,
      );
    }

    // Verify each terminal's events contain ONLY its own marker
    for (let i = 0; i < count; i++) {
      const t = terminals[i]!;
      const tData = events
        .filter((e): e is Extract<WireEvent, { event: "terminal.data" }> => e.event === "terminal.data" && e.params.id === t.id)
        .map((e) => e.params.data)
        .join("");
      expect(plain(tData)).toContain(`marker-${i}-${t.id}`);
      for (let j = 0; j < count; j++) {
        if (i !== j) {
          expect(plain(tData)).not.toContain(`marker-${j}-${terminals[j]!.id}`);
        }
      }
    }
  });
});
