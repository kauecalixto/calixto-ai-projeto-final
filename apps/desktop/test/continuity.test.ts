import { spawn } from "node:child_process";
import { existsSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  APP_DIR, ELECTRON_PATH, createWorkspace, daemonPid, invoke, isAlive, launch, makeUserData, removeDir, text, waitSaved, waitUntil, withTimeout, evalInRenderer,
  type Running,
} from "./helpers.ts";
import { echoSurvive, setSurvive } from "./shell-cmds.ts";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  while (cleanups.length) {
    try {
      await cleanups.pop()!();
    } catch {
      // best effort: a test that already closed its app must not fail the cleanup
    }
  }
});

function track(userData: string, ...running: Running[]): void {
  cleanups.push(async () => {
    for (const r of running) await r.app.close().catch(() => undefined);
    removeDir(userData);
  });
}

const cameraOf = async (r: Running, workspaceId: string) => {
  const reply = await invoke(r.page, "workspace.get", { workspaceId });
  if (!reply.ok) throw new Error(reply.error.message);
  return reply.result.camera as { x: number; y: number; zoom: number };
};
const activeId = async (r: Running) => {
  const reply = await invoke(r.page, "appState.resolveActiveWorkspace");
  if (!reply.ok) throw new Error(reply.error.message);
  return reply.result.workspaceId as string;
};

describe("AC-001.6 reopening the app restores workspace, camera and notes", () => {
  it("restores the last active workspace and its exact camera; other workspaces keep their own", async () => {
    const userData = makeUserData();
    const first = await launch(userData);
    track(userData, first);

    await createWorkspace(first.page, "Alfa");
    await createWorkspace(first.page, "Beta");
    await first.page.click("[data-action=pan-right]");
    await first.page.click("[data-action=pan-right]");
    await first.page.click("[data-action=pan-down]");
    await first.page.click("[data-action=zoom-in]");
    await first.page.click("[data-testid=add-note]");
    await first.page.waitForFunction(() => document.querySelector("[data-testid=node-count]")?.textContent === "1 nó(s)");
    await waitSaved(first.page);

    const betaId = await activeId(first);
    const before = await cameraOf(first, betaId);
    expect(before.zoom).toBe(1.25); // the zoom step really happened
    expect(before.x).not.toBe(0); // and so did the pan
    const pid = await daemonPid(first.app);
    await first.app.close();
    await waitUntil(() => !isAlive(pid), 15_000, "daemon to exit with the app");

    const second = await launch(userData);
    track(userData, second);
    expect(await text(second.page, "title")).toBe("Beta");
    expect(await activeId(second)).toBe(betaId);
    expect(await cameraOf(second, betaId)).toEqual(before); // bit-for-bit, not just the rounded readout
    expect(await text(second.page, "node-count")).toBe("1 nó(s)");
    expect(await second.page.locator("[data-testid=workspace-list] li").allInnerTexts()).toEqual(["Alfa", "Beta"]);

    // Alfa was never touched: default camera, no nodes.
    await second.page.locator("[data-testid=workspace-list] li", { hasText: "Alfa" }).click();
    await second.page.waitForFunction(() => document.querySelector("[data-testid=title]")?.textContent === "Alfa");
    expect(await text(second.page, "camera")).toBe("100%");
    expect(await text(second.page, "node-count")).toBe("0 nó(s)");
    await waitSaved(second.page);
    await second.app.close();

    // Selecting Alfa was itself remembered.
    const third = await launch(userData);
    track(userData, third);
    expect(await text(third.page, "title")).toBe("Alfa");
  });
});

describe("the interface can die without losing anything (AC-004.4, daemon half)", () => {
  it("a crashed renderer is reloaded; the daemon keeps the same pid and the data is intact", async () => {
    const userData = makeUserData();
    const r = await launch(userData);
    track(userData, r);
    await createWorkspace(r.page, "Sobrevivente");
    await r.page.click("[data-testid=add-note]");
    await r.page.waitForFunction(() => document.querySelector("[data-testid=node-count]")?.textContent === "1 nó(s)");
    const pid = await daemonPid(r.app);

    await r.app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]!.webContents.forcefullyCrashRenderer();
    });

    const snapshot = () =>
      withTimeout(
        evalInRenderer<{ ready?: string; title?: string; nodes?: string }>(
          r.app,
          `({ ready: document.body?.dataset.ready, title: document.querySelector("[data-testid=title]")?.textContent, nodes: document.querySelector("[data-testid=node-count]")?.textContent })`,
        ),
        3_000,
        "read the reloaded page",
      );
    let last: unknown = "never observed";
    await waitUntil(
      async () => {
        try {
          const shown = await snapshot();
          last = shown;
          return shown.ready === "true" && shown.title === "Sobrevivente" && shown.nodes === "1 nó(s)";
        } catch (error) {
          last = `read failed: ${error instanceof Error ? error.message : String(error)}`;
          return false; // the page is mid-reload
        }
      },
      40_000,
      "renderer to come back showing the same workspace",
    ).catch((error: Error) => {
      throw new Error(`${error.message}; last observation: ${JSON.stringify(last)}`);
    });

    expect(await daemonPid(r.app)).toBe(pid);
    expect(isAlive(pid)).toBe(true);
    // Fully usable again: talk to the daemon through the reloaded page and see the result rendered.
    await evalInRenderer(r.app, `window.calixto.invoke("workspace.create", { name: "Depois da queda" })`);
    const names = await evalInRenderer<string[]>(
      r.app,
      `window.calixto.invoke("workspace.list", {}).then((reply) => reply.result.map((w) => w.name))`,
    );
    expect(names).toEqual(["Sobrevivente", "Depois da queda"]);
  });

  it("AC-004.4 terminal survives renderer crash: shell keeps PID, env vars and scrollback", async () => {
    const userData = makeUserData();
    const r = await launch(userData);
    track(userData, r);

    await createWorkspace(r.page, "TerminalContinuity");
    const wsId = await activeId(r);

    // Create a cmd terminal via UI
    await r.page.selectOption("#terminal-shell", "cmd");
    await r.page.click("#terminal-create");

    // Wait until terminal is listed in the UI select
    await waitUntil(
      async () => {
        const text = await r.page.locator("#terminal-select option").first().textContent();
        return text != null && text.includes("PID:");
      },
      15_000,
      "terminal creation in UI",
    );

    const termOption = await r.page.locator("#terminal-select option").first().textContent();
    const match = termOption?.match(/PID:\s*(\d+)/);
    const termPid = Number(match?.[1]);
    expect(termPid).toBeGreaterThan(0);
    expect(isAlive(termPid)).toBe(true);

    const termId = await r.page.locator("#terminal-select").inputValue();
    expect(termId).toBeTruthy();

    // Set an environment variable in this running shell
    await r.page.fill("#terminal-input", setSurvive);
    await r.page.click("#terminal-send");

    // Wait for the echo/prompt in terminal output
    await waitUntil(
      async () => {
        const out = await r.page.locator("#terminal-output").innerText();
        return out.includes("CALIXTO_SURVIVE=42");
      },
      10_000,
      "terminal output to show typed command",
    );

    const daemon_pid = await daemonPid(r.app);

    // CRASH the renderer process
    await r.app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]!.webContents.forcefullyCrashRenderer();
    });

    // Helper that avoids hanging during mid-reload
    const safeEval = <T>(code: string, ms = 3_000) => withTimeout(evalInRenderer<T>(r.app, code), ms, "safeEval");

    // Wait for reloaded page to be ready and have restored the terminal
    let lastSnap: unknown = "none";
    await waitUntil(
      async () => {
        try {
          const snap = await safeEval<{ ready?: string; optCount?: number; optText?: string }>(
            `({
              ready: document.body?.dataset.ready,
              optCount: document.querySelectorAll("#terminal-select option").length,
              optText: document.querySelector("#terminal-select option")?.textContent || "",
            })`,
          );
          lastSnap = snap;
          return snap.ready === "true" && (snap.optCount ?? 0) > 0 && Boolean(snap.optText?.includes("PID:"));
        } catch (err) {
          lastSnap = `eval error: ${err instanceof Error ? err.message : String(err)}`;
          return false;
        }
      },
      40_000,
      "renderer to reload and restore terminal",
    ).catch((err: Error) => {
      throw new Error(`${err.message}; last observation: ${JSON.stringify(lastSnap)}`);
    });

    // Daemon PID and terminal PID must be identical
    expect(await daemonPid(r.app)).toBe(daemon_pid);
    const reloadedText = await safeEval<string>(
      `document.querySelector("#terminal-select option")?.textContent || ""`,
    );
    const reloadedPidMatch = reloadedText.match(/PID:\s*(\d+)/);
    const reloadedPid = Number(reloadedPidMatch?.[1]);
    expect(reloadedPid).toBe(termPid);
    expect(isAlive(termPid)).toBe(true);

    // Scrollback must have restored the previous output
    const restoredOutput = await safeEval<string>(
      `document.querySelector("#terminal-output")?.textContent || ""`,
    );
    expect(restoredOutput).toContain("CALIXTO_SURVIVE=42");

    // Now send command to verify the shell's memory (environment variable) survived
    await safeEval(
      `window.calixto.invoke("terminal.write", { workspaceId: ${JSON.stringify(wsId)}, terminalId: ${JSON.stringify(termId)}, data: ${JSON.stringify(echoSurvive + "\r")} })`,
    );

    await waitUntil(
      async () => {
        try {
          const text = await safeEval<string>(
            `document.querySelector("#terminal-output")?.textContent || ""`,
          );
          return text.includes("SURVIVED=42");
        } catch {
          return false;
        }
      },
      15_000,
      "terminal output to receive SURVIVED=42 from surviving shell",
    );

    // Security assertions:
    // 1. write > 64 KiB rejected
    const bigReply = await safeEval<{ ok: boolean; error: { code: string } }>(
      `window.calixto.invoke("terminal.write", { workspaceId: ${JSON.stringify(wsId)}, terminalId: ${JSON.stringify(termId)}, data: "x".repeat(65537) })`,
    );
    expect(bigReply.ok).toBe(false);
    expect(bigReply.error.code).toBe("INVALID_PARAMS");

    // 2. foreign workspace rejected
    const foreignReply = await safeEval<{ ok: boolean; error: { code: string } }>(
      `window.calixto.invoke("terminal.write", { workspaceId: "non-existent-ws", terminalId: ${JSON.stringify(termId)}, data: "echo hi\\r" })`,
    );
    expect(foreignReply.ok).toBe(false);
    expect(foreignReply.error.code).toBe("NOT_FOUND");

    // Close the app and verify daemon and shell processes exit cleanly without orphans
    await r.app.close();
    await waitUntil(() => !isAlive(daemon_pid), 15_000, "daemon to exit on app close");
    await waitUntil(() => !isAlive(termPid), 10_000, "shell process to exit on app close");
    expect(isAlive(termPid)).toBe(false);
  });

  it("the daemon never outlives the app: no orphan process after closing", async () => {
    const userData = makeUserData();
    const r = await launch(userData);
    track(userData, r);
    const pid = await daemonPid(r.app);
    expect(isAlive(pid)).toBe(true);
    await r.app.close();
    await waitUntil(() => !isAlive(pid), 15_000, "daemon to exit");
  });
});

describe("startup edge cases", () => {
  it("a damaged database is quarantined, the user is told, and the app still works", async () => {
    const userData = makeUserData();
    writeFileSync(join(userData, "calixto.db"), Buffer.from("this used to be a database ".repeat(400)));
    const r = await launch(userData);
    track(userData, r);

    const banner = r.page.locator("[data-testid=banner]");
    await banner.waitFor({ state: "visible", timeout: 20_000 });
    const message = await banner.innerText();
    expect(message).toContain("quarentena");
    expect(message).toContain("Nenhum backup válido");
    const quarantined = readdirSync(join(userData, "quarantine"));
    expect(quarantined.some((n) => n.startsWith("calixto.db.") && n.endsWith(".corrupt"))).toBe(true);

    await createWorkspace(r.page, "Recomeço");
    expect(await text(r.page, "title")).toBe("Recomeço");
  });

  it("a second instance on the same user data exits and leaves the first one untouched", async () => {
    const userData = makeUserData();
    const r = await launch(userData);
    track(userData, r);
    await createWorkspace(r.page, "Única");
    const pid = await daemonPid(r.app);

    const second = spawn(ELECTRON_PATH, [APP_DIR, `--user-data-dir=${userData}`], { stdio: "ignore", env: { ...process.env, CALIXTO_E2E: "1" } });
    const code = await new Promise<number | null>((resolve, reject) => {
      const timer = setTimeout(() => {
        second.kill("SIGKILL");
        reject(new Error("second instance did not exit"));
      }, 45_000);
      second.once("exit", (c) => {
        clearTimeout(timer);
        resolve(c);
      });
    });
    expect(code).toBe(0);
    expect(r.app.windows()).toHaveLength(1);
    expect(await daemonPid(r.app)).toBe(pid);
    expect(isAlive(pid)).toBe(true);
    expect(existsSync(join(userData, "calixto.db"))).toBe(true);
    expect(await text(r.page, "title")).toBe("Única");
  });
});
