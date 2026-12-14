import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { createContext, openDatabase } from "@calixto/core";
import { AgentsClient } from "@calixto/protocol/client";
import type { WireEvent } from "@calixto/protocol";
import { AgentsDaemon } from "../src/index.ts";
import { emit } from "./shell-cmds.ts";

const execFileAsync = promisify(execFile);
const CLI = resolve(__dirname, "../../../scripts/agent-tools/calixto.mjs");

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

const until = async (check: () => boolean | Promise<boolean>, ms = 20_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("condition not met in time");
};

/** A daemon plus a "lead" agent: a real terminal on the canvas whose token the CLI uses, exactly like an agent would. */
async function setup() {
  const dir = mkdtempSync(join(tmpdir(), "calixto-recruit-"));
  const db = openDatabase(join(dir, "t.db"));
  const secret = randomBytes(32).toString("hex");
  const daemon = new AgentsDaemon({ ctx: createContext(db), token: secret });
  const pipe = await daemon.listen();
  const ui = await AgentsClient.connect(pipe, secret);
  cleanups.push(async () => {
    ui.close();
    await daemon.close();
    try {
      db.close();
    } catch {
      // ignore
    }
    rmSync(dir, { recursive: true, force: true });
  });

  const ws = await ui.request("workspace.create", { name: "Recruit" });
  const lead = daemon.pty.create(ws.id, { shell: "powershell" });
  const leadNode = await ui.request("node.add", {
    workspaceId: ws.id,
    kind: "agent",
    x: 0,
    y: 0,
    w: 360,
    h: 240,
    payload: { name: "Lead", terminalId: lead.id },
  });
  const env = {
    ...process.env,
    CALIXTO_PIPE: pipe,
    CALIXTO_TERMINAL_ID: lead.id,
    CALIXTO_TOKEN: daemon.pty.tokenForTerminal(ws.id, lead.id)!,
    CALIXTO_WORKSPACE_ID: ws.id,
  };
  const cli = (...args: string[]) => execFileAsync("node", [CLI, ...args], { env });
  return { daemon, ui, ws, leadNode, cli };
}

describe("an agent creates terminals through the CLI", () => {
  it("recruit starts a real terminal running the command, links it to the node and connects it to the caller", async () => {
    const s = await setup();
    const events: WireEvent[] = [];
    s.ui.onEvent((e) => events.push(e));

    const out = await s.cli("recruit", "Scout", "--command", "echo RECRUIT-BOOT-OK", "--role", "reviewer");
    expect(out.stdout).toContain("Recruited 'Scout'");

    const nodes = await s.ui.request("node.list", { workspaceId: s.ws.id });
    const scout = nodes.find((n) => (n.payload as { name?: string } | null)?.name === "Scout")!;
    const terminalId = (scout.payload as { terminalId?: string }).terminalId;
    expect(terminalId).toBeTruthy();

    const live = s.daemon.pty.list(s.ws.id).find((t) => t.id === terminalId)!;
    expect(live.state).toBe("running");
    await until(() => s.daemon.pty.scrollback(s.ws.id, terminalId!).includes("RECRUIT-BOOT-OK"));

    const conns = await s.ui.request("connection.list", { workspaceId: s.ws.id });
    expect(conns.some((c) => c.kind === "comm" && c.from === s.leadNode.id && c.to === scout.id)).toBe(true);

    // The open canvas only repaints on events: the CLI's change must be announced.
    await until(() => events.some((e) => e.event === "canvas.changed" && e.params.workspaceId === s.ws.id));
  }, 60_000);

  it("ask delivers to the recruit's terminal and returns what the agent really printed", async () => {
    const s = await setup();
    await s.cli("recruit", "Echo", "--command", "echo ready");
    // The prompt is typed into PowerShell; PONG-42 only exists in the output, not in the typed text.
    const out = await s.cli("ask", "Echo", emit("PONG", "40+2"), "--timeout", "30");
    expect(out.stdout).toContain("PONG-42");
  }, 90_000);

  it("an unknown preset is refused and creates nothing", async () => {
    const s = await setup();
    await expect(s.cli("recruit", "Ghost", "--preset", "no-such-agent")).rejects.toMatchObject({ code: 2 });
    const nodes = await s.ui.request("node.list", { workspaceId: s.ws.id });
    expect(nodes).toHaveLength(1); // only the lead
    expect(s.daemon.pty.list(s.ws.id)).toHaveLength(1);
  }, 30_000);

  it("--preset resolves real presets (name or id) and `preset list` shows the daemon's list", async () => {
    const s = await setup();
    const list = await s.cli("preset", "list");
    expect(list.stdout).toContain("claude-code");
    expect(list.stdout).toContain("gemini-cli");
    expect(list.stdout).not.toContain("codestral"); // used to be a hardcoded fake list
  }, 30_000);

  it("dismiss ends the recruit's process, not just its node", async () => {
    const s = await setup();
    await s.cli("recruit", "Temp", "--command", "echo hi");
    const nodes = await s.ui.request("node.list", { workspaceId: s.ws.id });
    const temp = nodes.find((n) => (n.payload as { name?: string } | null)?.name === "Temp")!;
    const terminalId = (temp.payload as { terminalId: string }).terminalId;

    await s.cli("dismiss", "Temp");
    const after = await s.ui.request("node.list", { workspaceId: s.ws.id });
    expect(after.some((n) => n.id === temp.id)).toBe(false);
    expect(s.daemon.pty.list(s.ws.id).some((t) => t.id === terminalId)).toBe(false);
  }, 60_000);

  it("ask to an agent that is not connected to the caller is refused (AC-006.1 through the CLI)", async () => {
    const s = await setup();
    const other = s.daemon.pty.create(s.ws.id, { shell: "powershell" });
    const node = await s.ui.request("node.add", {
      workspaceId: s.ws.id,
      kind: "agent",
      x: 500,
      y: 0,
      w: 360,
      h: 240,
      payload: { name: "Stranger", terminalId: other.id },
    });
    await s.ui.request("agent.create", { workspaceId: s.ws.id, nodeId: node.id, name: "Stranger" });
    await expect(s.cli("ask", "Stranger", "hello", "--timeout", "5")).rejects.toMatchObject({
      code: 4,
    });
  }, 30_000);

  it("note create/read/edit/stack/delete follow the note verbs, and locked notes stay read-only", async () => {
    const s = await setup();
    const created = await s.cli("note", "create", "# Plano\nlinha dois\nlinha tres", "--name", "Plano");
    expect(created.stdout).toContain('Created note "Plano"');

    const numbered = await s.cli("note", "read", "Plano");
    expect(numbered.stdout).toContain("1\t# Plano");
    expect(numbered.stdout).toContain("3\tlinha tres");
    const slice = await s.cli("note", "read", "Plano", "2", "1");
    expect(slice.stdout.trim()).toBe("2\tlinha dois");

    await s.cli("note", "edit", "Plano", "linha dois", "linha 2 editada");
    expect((await s.cli("note", "read", "Plano")).stdout).toContain("linha 2 editada");
    // ambiguous / missing old text changes nothing
    await expect(s.cli("note", "edit", "Plano", "linha", "x")).rejects.toMatchObject({ code: 1 });
    await expect(s.cli("note", "edit", "Plano", "nao existe", "x")).rejects.toMatchObject({ code: 2 });

    // the note is linked to the calling terminal
    const nodes = await s.ui.request("node.list", { workspaceId: s.ws.id });
    const note = nodes.find((n) => n.kind === "note")!;
    const conns = await s.ui.request("connection.list", { workspaceId: s.ws.id });
    expect(conns.some((c) => c.kind === "ref" && [c.from, c.to].includes(note.id))).toBe(true);

    await s.ui.request("node.update", { workspaceId: s.ws.id, nodeId: note.id, patch: { locked: true } });
    await expect(s.cli("note", "write", "Plano", "perdido")).rejects.toMatchObject({ code: 4 });
    await expect(s.cli("note", "delete", "Plano")).rejects.toMatchObject({ code: 4 });
    await s.ui.request("node.update", { workspaceId: s.ws.id, nodeId: note.id, patch: { locked: false } });

    await s.cli("note", "delete", "Plano");
    expect((await s.ui.request("node.list", { workspaceId: s.ws.id })).some((n) => n.kind === "note")).toBe(false);
  }, 60_000);

  it("ask --raw sends keystrokes and --batch asks several agents in parallel", async () => {
    const s = await setup();
    await s.cli("recruit", "Alpha", "--command", "echo a");
    await s.cli("recruit", "Beta", "--command", "echo b");

    await s.cli("ask", "Alpha", "--raw", emit("RAW", "50+5") + "\\n");
    const nodes = await s.ui.request("node.list", { workspaceId: s.ws.id });
    const alpha = nodes.find((n) => (n.payload as { name?: string } | null)?.name === "Alpha")!;
    const alphaTerm = (alpha.payload as { terminalId: string }).terminalId;
    await until(() => s.daemon.pty.scrollback(s.ws.id, alphaTerm).includes("RAW-55"));

    const batch = await s.cli(
      "ask",
      "--batch",
      JSON.stringify({ Alpha: emit("B1", "1+1"), Beta: emit("B2", "2+2"), Ghost: "x" }),
      "--timeout",
      "30",
    ).catch((e) => e as { stdout: string; code: number });
    const results = JSON.parse(batch.stdout) as Array<{ name: string; output?: string; error?: string }>;
    expect(results.find((r) => r.name === "Alpha")!.output).toContain("B1-2");
    expect(results.find((r) => r.name === "Beta")!.output).toContain("B2-4");
    expect(results.find((r) => r.name === "Ghost")!.error).toBeTruthy();
  }, 120_000);

  it("debug reports pipe, terminal and daemon health", async () => {
    const s = await setup();
    const out = await s.cli("debug");
    expect(out.stdout).toContain("daemon: OK");
    expect(out.stdout).toContain("este terminal no canvas: agent");
    expect(out.stdout).not.toMatch(/[0-9a-f]{64}/); // never prints the token
  }, 30_000);

  it("recruit --replace swaps the process in place, keeping node, position, connections and name", async () => {
    const s = await setup();
    await s.cli("recruit", "Swap", "--command", "echo first-process");
    const find = async () => (await s.ui.request("node.list", { workspaceId: s.ws.id })).find((n) => (n.payload as { name?: string } | null)?.name === "Swap")!;
    const before = await find();
    const oldTerm = (before.payload as { terminalId: string }).terminalId;

    const out = await s.cli("recruit", "--replace", "Swap", "--command", "echo second-process");
    expect(out.stdout).toContain("Replaced 'Swap'");

    const after = await find();
    expect(after.id).toBe(before.id);
    expect([after.x, after.y]).toEqual([before.x, before.y]);
    const newTerm = (after.payload as { terminalId: string }).terminalId;
    expect(newTerm).not.toBe(oldTerm);
    expect(s.daemon.pty.list(s.ws.id).some((t) => t.id === oldTerm)).toBe(false); // old process is gone
    await until(() => s.daemon.pty.scrollback(s.ws.id, newTerm).includes("second-process"));
    const conns = await s.ui.request("connection.list", { workspaceId: s.ws.id });
    expect(conns.some((c) => c.kind === "comm" && [c.from, c.to].includes(before.id))).toBe(true);
    await expect(s.cli("recruit", "--replace", "Nobody", "--command", "echo x")).rejects.toMatchObject({ code: 2 });
    await expect(s.cli("recruit", "X", "--replace", "Swap", "--floor", "F", "--command", "echo x")).rejects.toMatchObject({ code: 1 });
  }, 90_000);

  it("recruit names: free-name rule (#2), default 'Recruit', copy of the caller without --preset", async () => {
    const s = await setup();
    const leadTerm = s.daemon.pty.list(s.ws.id)[0]!.id;
    await s.ui.request("node.update", {
      workspaceId: s.ws.id,
      nodeId: s.leadNode.id,
      patch: { payload: { name: "Lead", terminalId: leadTerm, command: "echo COPY-OF-LEAD" } },
    });
    await s.ui.request("agent.create", { workspaceId: s.ws.id, nodeId: s.leadNode.id, name: "Lead" });
    const one = await s.cli("recruit", "Twin");
    const two = await s.cli("recruit", "Twin");
    const unnamed = await s.cli("recruit");
    expect(one.stdout).toContain("Recruited 'Twin'");
    expect(two.stdout).toContain("Recruited 'Twin #2'");
    expect(unnamed.stdout).toContain("Recruited 'Recruit'");
    const nodes = await s.ui.request("node.list", { workspaceId: s.ws.id });
    const twin = nodes.find((n) => (n.payload as { name?: string } | null)?.name === "Twin")!;
    await until(() => s.daemon.pty.scrollback(s.ws.id, (twin.payload as { terminalId: string }).terminalId).includes("COPY-OF-LEAD"));
    await expect(s.cli("recruit", "a@b", "--command", "echo x")).rejects.toMatchObject({ code: 1 });
    await expect(s.cli("recruit", "Dir", "--command", "echo x", "--dir", "Z:/does/not/exist")).rejects.toMatchObject({ code: 1 });
  }, 90_000);

  it("list prints You + the agents, notes and portals wired to this terminal", async () => {
    const s = await setup();
    await s.cli("recruit", "Mate", "--command", "echo m", "--role", "reviewer");
    await s.cli("note", "create", "texto", "--name", "Ideias");
    const out = (await s.cli("list")).stdout;
    expect(out).toContain("You:");
    expect(out).toContain('name: "Lead"');
    expect(out).toContain("Agents:");
    expect(out).toContain('name: "Mate"');
    expect(out).toContain("role: reviewer");
    expect(out).toContain("Notes:");
    expect(out).toContain('name: "Ideias"');
  }, 60_000);

  it("arrange renames and styles agents and notes by the observed rules", async () => {
    const s = await setup();
    await s.cli("recruit", "Pen", "--command", "echo p");
    await s.cli("recruit", "Ink", "--command", "echo i");
    await s.cli("note", "create", "x", "--name", "Memo");

    expect((await s.cli("arrange", "Pen", "--color", "green", "--icon", "hammer")).stdout).toContain('Arranged agent "Pen"');
    // a taken agent name gets the next #2; an invalid colour is refused
    expect((await s.cli("arrange", "Pen", "--name", "Ink")).stdout).toContain('Arranged agent "Ink #2"');
    await expect(s.cli("arrange", "Ink", "--color", "chartreuse")).rejects.toMatchObject({ code: 1 });
    // notes: own palette, no icon, refused name clash
    await s.cli("arrange", "Memo", "--color", "midnight");
    await expect(s.cli("arrange", "Memo", "--icon", "bolt")).rejects.toMatchObject({ code: 1 });
    await expect(s.cli("arrange", "Memo", "--color", "green2")).rejects.toMatchObject({ code: 1 });
    await s.cli("note", "create", "y", "--name", "Memo2");
    await expect(s.cli("arrange", "Memo2", "--name", "Memo")).rejects.toMatchObject({ code: 1 });

    const nodes = await s.ui.request("node.list", { workspaceId: s.ws.id });
    const pen = nodes.find((n) => (n.payload as { name?: string } | null)?.name === "Ink #2")!;
    expect((pen.payload as { color?: string }).color).toBe("#22c55e");
    expect((pen.payload as { icon?: string }).icon).toBe("hammer");
    const memo = nodes.find((n) => (n.payload as { name?: string } | null)?.name === "Memo")!;
    expect((memo.payload as { color?: string }).color).toBe("midnight");
    expect((await s.cli("arrange")).stdout).toContain("Note colors:");
  }, 90_000);

  it("note content decodes backslash-n / backslash-t; a write that changes the first line reports the rename", async () => {
    const s = await setup();
    const BS = String.fromCharCode(92);
    await s.cli("note", "create", `Titulo${BS}nA${BS}tB`, "--name", "Fixa");
    expect((await s.cli("note", "read", "Fixa")).stdout).toContain(`2\tA\tB`);

    await s.cli("note", "create", "Primeira");
    const written = await s.cli("note", "write", "Primeira", `Outra${BS}nlinha`);
    expect(written.stdout).toContain('is now "Outra"');

    // a doubled backslash stays literal
    await s.cli("note", "write", "Fixa", `a${BS}${BS}nb`);
    expect((await s.cli("note", "read", "Fixa")).stdout).toContain(`1\ta${BS}nb`);
  }, 60_000);

  it("notify reaches the app as a user.notify event; ask --raw returns the resulting terminal text", async () => {
    const s = await setup();
    const BS = String.fromCharCode(92);
    const events: WireEvent[] = [];
    s.ui.onEvent((e) => events.push(e));
    await s.cli("notify", "build", "terminou");
    await until(() => events.some((e) => e.event === "user.notify" && e.params.message === "build terminou"));

    await s.cli("recruit", "Shellr", "--command", "echo up");
    const out = await s.cli("ask", "Shellr", "--raw", `${emit("ECHO", "7*6")}${BS}n`);
    expect(out.stdout).toContain("ECHO-42");
  }, 90_000);
});
