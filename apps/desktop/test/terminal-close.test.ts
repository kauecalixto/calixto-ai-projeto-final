import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWorkspace, invoke, launch, makeUserData, removeDir, type Running } from "./helpers.js";

describe("Fechar terminal não mostra erro", () => {
  let running: Running;
  const seen: string[] = [];

  beforeEach(async () => {
    seen.length = 0;
    running = await launch(makeUserData());
    const { page, app } = running;
    page.on("pageerror", (e) => seen.push(`pageerror: ${e.message}`));
    page.on("console", (m) => {
      if (m.type() === "error") seen.push(`console.error: ${m.text()}`);
    });
    // saída do processo principal (inclui a do daemon, que ele repassa)
    app.process().stderr?.on("data", (d: Buffer) => seen.push(`stderr: ${d.toString().trim()}`));
    app.process().stdout?.on("data", (d: Buffer) => seen.push(`stdout: ${d.toString().trim()}`));
  });

  afterEach(async () => {
    try {
      await running.app.close();
    } finally {
      removeDir(running.userData);
    }
  });

  const toasts = () => running.page.evaluate(() => [...document.querySelectorAll(".toast")].map((t) => t.textContent ?? ""));
  const statusText = () => running.page.evaluate(() => document.querySelector("[data-testid=camera-status], #status-text, .status-pill")?.textContent ?? "");

  async function addTerminal(command: string) {
    const { page } = running;
    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    if (command) await page.fill("#terminal-init-cmd-input", command);
    await page.click("#terminal-modal-submit");
    await page.waitForSelector("#terminal-create-modal", { state: "hidden", timeout: 8000 });
  }

  /** Fecha o último cartão de terminal pelo botão do cabeçalho e devolve o que apareceu na tela e nos logs. */
  async function closeLastTerminal() {
    const { page } = running;
    const card = page.locator(".canvas-card[data-node-kind=terminal], .canvas-card[data-node-kind=agent]").last();
    await card.hover();
    await card.locator(".traffic-dot.close, .node-btn[title='Excluir nó']").first().click();
    await page.waitForTimeout(2500);
    return { toasts: await toasts(), status: await statusText() };
  }

  const cases: Array<[string, string]> = [
    ["shell ocioso", ""],
    ["loop gerando saída", "while ($true) { 'x' * 60; Start-Sleep -Milliseconds 50 }"],
    ["processo filho em execução", "Start-Process -NoNewWindow ping -ArgumentList '-t','127.0.0.1' | Out-Null; Start-Sleep 60"],
    ["comando que já terminou", "echo pronto"],
  ];

  it("um programa que termina sozinho com erro continua avisando (a correção não esconde falha real)", { timeout: 60_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Erro real");
    await addTerminal("exit 3");
    await page.waitForSelector(".toast.error", { timeout: 15_000 });
    expect(await page.locator(".toast.error").first().textContent()).toMatch(/encerrou com erro \(código 3\)/);
  });

  for (const [label, command] of cases) {
    it(`fechar: ${label}`, { timeout: 90_000 }, async () => {
      const { page } = running;
      await createWorkspace(page, "Fechar");
      await addTerminal(command);
      await page.waitForTimeout(2500);
      const before = seen.length;
      const out = await closeLastTerminal();
      console.log(`[${label}]`, JSON.stringify({ ...out, novos: seen.slice(before) }));
      expect(await page.locator(".canvas-card[data-node-kind=terminal], .canvas-card[data-node-kind=agent]").count()).toBe(0);
      expect(out.toasts.filter((t) => /erro|falha|não foi|error/i.test(t))).toEqual([]);
      expect(seen.slice(before).filter((l) => /error|exception|failed|AttachConsole|ENOENT|EPERM/i.test(l))).toEqual([]);
      const ws = await page.evaluate(() => (window as any).__currentWorkspaceId as string);
      const reply = await invoke(page, "terminal.list", { workspaceId: ws });
      expect(reply.ok && reply.result).toEqual([]);
    });
  }
});
