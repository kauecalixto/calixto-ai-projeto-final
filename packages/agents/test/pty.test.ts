import { execFileSync, execSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { LIMITS, LimitError, PtyManager, TerminalNotFoundError, TerminalStateError, cleanEnv, prependPath, type PtyEvent } from "../src/pty/manager.ts";

const managers: PtyManager[] = [];
const make = (options: ConstructorParameters<typeof PtyManager>[0] = {}) => {
  const m = new PtyManager(options);
  managers.push(m);
  return m;
};
afterEach(async () => {
  while (managers.length) await managers.pop()!.killAll();
});

const WIN = process.platform === "win32";
/** Repete `echo <prefix>-<i>` de 1 a n, no shell do sistema (cmd no Windows, o shell de login no macOS/Linux). */
const loop = (n: number, prefix: string) => (WIN ? `for /L %i in (1,1,${n}) do @echo ${prefix}-%i` : `for i in $(seq 1 ${n}); do echo ${prefix}-$i; done`);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** How many times `needle` appears. ConPTY repositions the cursor with escape codes instead of always ending lines with a newline, so line-anchored regexes are fragile; the typed command plus its output make 2. */
const count = (haystack: string, needle: string) => haystack.split(needle).length - 1;
async function waitFor(predicate: () => boolean, ms: number, label: string): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < ms) {
    if (predicate()) return;
    await sleep(25);
  }
  throw new Error(`timed out waiting for: ${label}`);
}
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const pingPids = (): number[] => {
  try {
    return execSync('tasklist /FI "IMAGENAME eq PING.EXE" /NH /FO CSV', { encoding: "utf8" })
      .split("\n")
      .filter((l) => l.toUpperCase().includes("PING.EXE"))
      .map((l) => Number(l.split('","')[1]));
  } catch {
    return [];
  }
};
/** Processos "netos" do teste de órfãos: `ping` no Windows, `sleep 6001` no macOS/Linux. */
const grandchildPids = (): number[] => {
  if (WIN) return pingPids();
  try {
    return execFileSync("pgrep", ["-f", "sleep 600[1]"], { encoding: "utf8" }).split("\n").filter(Boolean).map(Number);
  } catch {
    return [];
  }
};
// eslint-disable-next-line no-control-regex
const plain = (s: string) => s.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007]*\u0007/g, "");

function collect(m: PtyManager) {
  const events: PtyEvent[] = [];
  m.onEvent((e) => events.push(e));
  const text = (id: string) => events.filter((e): e is Extract<PtyEvent, { kind: "data" }> => e.kind === "data" && e.id === id).map((e) => e.data).join("");
  return { events, text };
}

describe("environment handed to agents (real PowerShell)", () => {
  it("prependPath keeps a single PATH key whatever its spelling", () => {
    const env = { Path: "C:\\a", PATH: "C:\\b", Other: "1" };
    prependPath(env, "C:\\tools", "win32");
    expect(Object.keys(env).filter((k) => k.toLowerCase() === "path")).toHaveLength(1);
    expect(Object.values(env).find((v) => v.startsWith("C:\\tools;"))).toBe("C:\\tools;C:\\a");
    const lone = { PATH: "C:\\x" };
    prependPath(lone, "C:\\tools", "win32");
    expect(lone).toEqual({ PATH: "C:\\tools;C:\\x" });
  });

  it("the terminal gets no repeated variable names and no inherited NO_COLOR, but does get colour support", { timeout: 30_000 }, async () => {
    const saved = process.env.NO_COLOR;
    process.env.NO_COLOR = "1";
    try {
      const m = make({ toolsDir: WIN ? "C:\\Windows\\Temp" : "/tmp" });
      const seen = collect(m);
      // `Get-ChildItem Env:` throws "same key already added" when the block has PATH and Path together.
      const t = m.create("ws-env", {
        command: WIN
          ? "Write-Host ('P=' + @(Get-ChildItem Env: | Where-Object Name -like 'path').Count + ';NC=[' + $env:NO_COLOR + '];CT=' + $env:COLORTERM + ';')"
          : `echo "P=$(env | grep -ic '^path=');NC=[$NO_COLOR];CT=$COLORTERM;"`,
      });
      await waitFor(() => /P=\d+;NC=\[[^\]]*\];CT=\w*;/.test(plain(seen.text(t.id)).replace(/\r?\n/g, "")), 20_000, "env report");
      const out = plain(seen.text(t.id)).replace(/\r?\n/g, "");
      expect(out).toContain("P=1;NC=[];CT=truecolor;");
    } finally {
      if (saved === undefined) delete process.env.NO_COLOR;
      else process.env.NO_COLOR = saved;
    }
  });
});

describe("a real shell behind the terminal", () => {
  it("echoes a command, keeps scrollback, reports the exit code, and refuses writes afterwards", async () => {
    const m = make();
    const seen = collect(m);
    const t = m.create("ws1");
    expect(t).toMatchObject({ state: "running", shell: "cmd", cols: 80, rows: 24, exitCode: null });
    expect(alive(t.pid)).toBe(true);

    m.write("ws1", t.id, "echo hello-pty-ok\r");
    await waitFor(() => count(plain(seen.text(t.id)), "hello-pty-ok") >= 2, 15_000, "command output (typed echo + result)");
    expect(plain(m.scrollback("ws1", t.id))).toContain("hello-pty-ok");

    m.write("ws1", t.id, "exit 7\r");
    await waitFor(() => seen.events.some((e) => e.kind === "exit"), 15_000, "exit event");
    const exit = seen.events.find((e) => e.kind === "exit")!;
    expect(exit).toMatchObject({ kind: "exit", id: t.id, workspaceId: "ws1", exitCode: 7 });
    expect(m.list("ws1")[0]).toMatchObject({ state: "exited", exitCode: 7 });
    expect(() => m.write("ws1", t.id, "x")).toThrow(TerminalStateError);
    expect(plain(m.scrollback("ws1", t.id))).toContain("hello-pty-ok"); // still readable after exit
  });

  it("every data event comes before the exit event, exit is reported once, and events add up to the scrollback", async () => {
    const m = make({ scrollbackChars: 10 * 1024 * 1024 });
    const seen = collect(m);
    const t = m.create("ws1");
    m.write("ws1", t.id, loop(300, "row") + "\r");
    m.write("ws1", t.id, "exit\r");
    await waitFor(() => seen.events.some((e) => e.kind === "exit"), 20_000, "exit");
    await sleep(100);
    const exits = seen.events.filter((e) => e.kind === "exit");
    expect(exits).toHaveLength(1);
    expect(seen.events.at(-1)!.kind).toBe("exit"); // nothing arrives after exit
    expect(seen.text(t.id)).toBe(m.scrollback("ws1", t.id)); // nothing lost, nothing duplicated
    expect(plain(seen.text(t.id))).toContain("row-300");
  });

  it("a thousand-line burst is delivered in far fewer events than lines (output is batched)", async () => {
    const m = make({ scrollbackChars: 10 * 1024 * 1024 });
    const seen = collect(m);
    const t = m.create("ws1");
    m.write("ws1", t.id, loop(1000, "burst") + "\r");
    await waitFor(() => plain(seen.text(t.id)).includes("burst-1000"), 20_000, "end of burst");
    const dataEvents = seen.events.filter((e) => e.kind === "data").length;
    expect(dataEvents).toBeLessThan(500);
  });
});

describe("the shell's environment", () => {
  it("cleanEnv drops Electron/Calixto/NODE_OPTIONS variables and undefined values, keeps the rest", () => {
    const env = cleanEnv({
      PATH: "C:\\bin", Path: "C:\\bin2", HOME: "x", ELECTRON_RUN_AS_NODE: "1", electron_enable_logging: "1",
      CALIXTO_DB: "db", CALIXTO_E2E: "1", NODE_OPTIONS: "--inspect", NODE_ENV: "test", EMPTY: undefined,
    });
    expect(Object.keys(env).sort()).toEqual(["HOME", "NODE_ENV", "PATH", "Path"]);
  });

  it("cleanEnv drops the identifiers of the Claude Code SESSION that started the daemon but keeps the user's own settings", () => {
    const env = cleanEnv({
      CLAUDECODE: "1", CLAUDE_CODE_CHILD_SESSION: "1", CLAUDE_CODE_ENTRYPOINT: "cli", CLAUDE_CODE_EXECPATH: "C:\claude.exe",
      CLAUDE_CODE_MESSAGING_SOCKET: "sock", CLAUDE_CODE_MESSAGING_TOKEN: "parent-secret", CLAUDE_CODE_SESSION_ID: "abc",
      CLAUDE_CODE_SESSION_ATTENDED: "1", CLAUDE_EFFORT: "medium", CLAUDE_PID: "123", CLAUDE_AGENT_SDK_VERSION: "1",
      ANTHROPIC_API_KEY: "mine", CLAUDE_CODE_USE_BEDROCK: "1", CLAUDE_CODE_OAUTH_TOKEN: "mine-too", PATH: "C:\bin",
    });
    expect(Object.keys(env).sort()).toEqual(["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_USE_BEDROCK", "PATH"]);
  });

  it("a variable the daemon runs with does not leak into the user's shell", async () => {
    const before = { a: process.env["ELECTRON_RUN_AS_NODE"], b: process.env["CALIXTO_DB"] };
    process.env["ELECTRON_RUN_AS_NODE"] = "1";
    process.env["CALIXTO_DB"] = "secret-db-path";
    try {
      const m = make();
      const seen = collect(m);
      const t = m.create("ws1");
      m.write("ws1", t.id, (WIN ? "echo A[%ELECTRON_RUN_AS_NODE%]B[%CALIXTO_DB%]C & echo DONE-ENV" : "echo A[$ELECTRON_RUN_AS_NODE]B[$CALIXTO_DB]C; echo DONE-ENV") + "\r");
      await waitFor(() => count(plain(seen.text(t.id)), "DONE-ENV") >= 2, 15_000, "env probe to finish");
      const out = plain(seen.text(t.id));
      expect(out).not.toContain("A[1]");
      expect(out).not.toContain("secret-db-path");
      expect(out).toContain(WIN ? "A[%ELECTRON_RUN_AS_NODE%]B[%CALIXTO_DB%]C" : "A[]B[]C"); // cmd leaves unset variables literal; sh expands them to nothing
    } finally {
      if (before.a === undefined) delete process.env["ELECTRON_RUN_AS_NODE"];
      else process.env["ELECTRON_RUN_AS_NODE"] = before.a;
      if (before.b === undefined) delete process.env["CALIXTO_DB"];
      else process.env["CALIXTO_DB"] = before.b;
    }
  });
});

describe("resize and limits", () => {
  it("resizing changes what the program inside sees", async () => {
    const m = make();
    const seen = collect(m);
    const t = m.create("ws1");
    m.resize("ws1", t.id, 100, 30);
    expect(m.list("ws1")[0]).toMatchObject({ cols: 100, rows: 30 });
    m.write("ws1", t.id, WIN ? "powershell -NoProfile -Command \"Write-Output ('W=' + [Console]::WindowWidth)\"\r" : "echo W=$(stty size | cut -d' ' -f2)\r");
    await waitFor(() => /W=100/.test(plain(seen.text(t.id))), 30_000, "child to report the new width");
  });

  it("rejects out-of-range sizes, oversized writes, and too many terminals", async () => {
    const m = make({ maxSessions: 3, maxPerWorkspace: 2 });
    const a = m.create("ws1");
    for (const [c, r] of [[0, 24], [80, 0], [LIMITS.maxCols + 1, 24], [80, LIMITS.maxRows + 1], [1.5, 24]] as const) {
      expect(() => m.resize("ws1", a.id, c, r)).toThrow(LimitError);
    }
    expect(() => m.write("ws1", a.id, "x".repeat(LIMITS.maxWriteChars + 1))).toThrow(LimitError);
    m.create("ws1");
    expect(() => m.create("ws1")).toThrow(/per workspace/); // 3rd in the same workspace
    m.create("ws2");
    expect(() => m.create("ws3")).toThrow(LimitError); // global cap of 3 reached
  });

  it("scrollback never exceeds its cap and keeps the most recent output", async () => {
    const m = make({ scrollbackChars: 2000 });
    const seen = collect(m);
    const t = m.create("ws1");
    m.write("ws1", t.id, loop(600, "line") + "\r");
    await waitFor(() => plain(seen.text(t.id)).includes("line-600"), 20_000, "end of output");
    const kept = m.scrollback("ws1", t.id);
    expect(kept.length).toBeLessThanOrEqual(2000);
    expect(plain(kept)).toContain("line-600");
    expect(plain(kept)).not.toMatch(/line-1\r?\n/);
    expect(seen.text(t.id).length).toBeGreaterThan(2000); // the events carried everything, only the replay is capped
  });
});

describe("workspace isolation", () => {
  it("a terminal belongs to one workspace; every other workspace sees 'not found'", async () => {
    const m = make();
    const t = m.create("A");
    expect(m.list("B")).toEqual([]);
    expect(m.list("A")).toHaveLength(1);
    expect(() => m.write("B", t.id, "echo x\r")).toThrow(TerminalNotFoundError);
    expect(() => m.resize("B", t.id, 90, 30)).toThrow(TerminalNotFoundError);
    expect(() => m.scrollback("B", t.id)).toThrow(TerminalNotFoundError);
    await expect(m.kill("B", t.id)).rejects.toThrow(TerminalNotFoundError);
    expect(alive(t.pid)).toBe(true); // the refused kill did nothing
    expect(m.list("A")[0]!.state).toBe("running");
  });

  it("events carry the workspace id so a client can filter", async () => {
    const m = make();
    const seen = collect(m);
    const a = m.create("A");
    const b = m.create("B");
    m.write("A", a.id, "echo only-in-a\r");
    m.write("B", b.id, "echo only-in-b\r");
    await waitFor(() => plain(seen.text(a.id)).includes("only-in-a") && plain(seen.text(b.id)).includes("only-in-b"), 15_000, "both outputs");
    expect(plain(seen.text(a.id))).not.toContain("only-in-b");
    expect(seen.events.filter((e) => e.id === a.id).every((e) => e.workspaceId === "A")).toBe(true);
  });
});

describe("no orphan processes (T-09)", () => {
  it("kill() ends the shell AND a long-running grandchild, and forgets the terminal", async () => {
    const m = make();
    const before = grandchildPids();
    const t = m.create("ws1");
    m.write("ws1", t.id, WIN ? "start /b ping -n 600 127.0.0.1 >nul\r" : "sleep 6001 &\r");
    await waitFor(() => grandchildPids().some((p) => !before.includes(p)), 15_000, "grandchild to start");
    const grandchildren = grandchildPids().filter((p) => !before.includes(p));

    await m.kill("ws1", t.id);
    await waitFor(() => !alive(t.pid) && grandchildren.every((p) => !alive(p)), 10_000, "shell and grandchild to die");
    expect(m.list("ws1")).toEqual([]);
  });

  it("killWorkspace and killAll leave nothing running", async () => {
    const m = make();
    const a1 = m.create("A");
    const a2 = m.create("A");
    const b = m.create("B");
    await m.killWorkspace("A");
    await waitFor(() => !alive(a1.pid) && !alive(a2.pid), 10_000, "workspace A shells to die");
    expect(alive(b.pid)).toBe(true); // other workspace untouched
    expect(m.list("A")).toEqual([]);
    await m.killAll();
    await waitFor(() => !alive(b.pid), 10_000, "last shell to die");
    expect(m.list("B")).toEqual([]);
  });

  it("an exited terminal is remembered for a while, then forgotten", async () => {
    const m = make({ exitedRetentionMs: 200 });
    const seen = collect(m);
    const t = m.create("ws1");
    m.write("ws1", t.id, "exit\r");
    await waitFor(() => seen.events.some((e) => e.kind === "exit"), 15_000, "exit");
    expect(m.list("ws1")).toHaveLength(1);
    await sleep(500);
    expect(m.list("ws1")).toEqual([]);
  });
});
