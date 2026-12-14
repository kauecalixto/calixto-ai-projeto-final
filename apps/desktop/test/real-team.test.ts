import { execFileSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWorkspace, invoke, launch, makeUserData, removeDir, type Running } from "./helpers.js";

/**
 * Conversa REAL: o Claude Code (líder) recruta o Antigravity pela CLI do app e manda uma tarefa a ele.
 * Gasta cota de verdade nos dois, então só roda com OC_REAL_CHAT=1 e se os CLIs existem.
 */
const has = (cmd: string): boolean => {
  try {
    execFileSync("where.exe", [cmd], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};
const enabled = process.env.OC_REAL_CHAT === "1" && has("claude") && has("agy");

describe("Equipe real: Claude lidera e ordena tarefa ao Antigravity", () => {
  let running: Running;
  beforeEach(async () => {
    running = await launch(makeUserData(), { CALIXTO_TERMINAL_RENDERER: "auto" });
  });
  afterEach(async () => {
    try {
      await running.app.close();
    } finally {
      removeDir(running.userData);
    }
  });

  it.skipIf(!enabled)("líder recruta o agy, pede uma tarefa e recebe a resposta dele", { timeout: 420_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Equipe real");
    const wsId = await page.evaluate(() => (window as any).__currentWorkspaceId as string);

    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    await page.fill("#terminal-name-input", "Lider");
    await page.fill(
      "#terminal-init-cmd-input",
      'Set-Location C:/Users/kaues/source/repos/calixto-ai; claude --allowedTools "Bash(calixto:*)" "Bash(calixto.cmd:*)"',
    );
    await page.click("#terminal-modal-submit");

    const screenOf = (title: string) =>
      page.locator(`.canvas-card:has(.node-title:text-is("${title}")) .canvas-terminal-screen`).first().evaluate((el) => (el.textContent ?? "").replace(/[\s]+/g, "")).catch(() => "");
    const until = async (fn: () => Promise<boolean>, ms: number, label: string) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        if (await fn()) return;
        await page.waitForTimeout(1000);
      }
      if (process.env.OC_SHOT) await page.screenshot({ path: `${process.env.OC_SHOT}-timeout.png` });
      throw new Error(`timeout: ${label}\n--- Lider ---\n${(await screenOf("Lider")).slice(-1500)}`);
    };

    await until(async () => /Try"|automodeon|shift\+tab/.test(await screenOf("Lider")), 60_000, "Claude pronto");
    const terms = (await invoke(page, "terminal.list", { workspaceId: wsId })) as any;
    const lead = (terms.result as Array<{ id: string }>)[0]!;

    const prompt =
      'Use a ferramenta Bash e execute exatamente estes dois comandos, em ordem: ' +
      '1) calixto recruit "Dev" --command agy   2) calixto ask "Dev" "Calcule 40+2 e responda somente com a palavra RESP-seguido-do-resultado, tudo junto, por exemplo RESP-7" --timeout 150 . ' +
      "Depois diga em uma linha o que o Dev respondeu.";
    await invoke(page, "terminal.write", { workspaceId: wsId, terminalId: lead.id, data: prompt });
    await page.waitForTimeout(800);
    await invoke(page, "terminal.write", { workspaceId: wsId, terminalId: lead.id, data: "\r" });

    await until(async () => (await page.locator('.canvas-card[data-kind="agent"]:has-text("Dev")').count()) > 0, 150_000, "nó Dev recrutado");
    await until(async () => /RESP-42/.test(await screenOf("Dev")), 200_000, "agy respondeu no próprio terminal");
    if (process.env.OC_SHOT) await page.screenshot({ path: `${process.env.OC_SHOT}-team.png` });
    await until(async () => (await screenOf("Lider")).includes("RESP-42"), 120_000, "líder relatou a resposta");
    expect(await page.locator(".connections-layer path.connection-line").count()).toBeGreaterThanOrEqual(1);
  });
});
