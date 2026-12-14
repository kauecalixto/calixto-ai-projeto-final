import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWorkspace, invoke as rawInvoke, launch, makeUserData, removeDir, type Running, withTerminalDump } from "./helpers.js";

async function invoke(page: Parameters<typeof rawInvoke>[0], method: string, params: unknown = {}): Promise<any> {
  const reply = await rawInvoke(page, method, params);
  if (!reply.ok) throw new Error(`${method}: ${reply.error.code} ${reply.error.message}`);
  return reply.result;
}

describe("Agentes recrutados e cabeçalho do agente", () => {
  let running: Running;
  beforeEach(async () => {
    running = await launch(makeUserData());
  });
  afterEach(async () => {
    try {
      await running.app.close();
    } finally {
      removeDir(running.userData);
    }
  });

  it("agentes recrutados pela CLI nascem separados do líder e entre si (nada encostado nem por cima)", { timeout: 120_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Espaco");
    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    await page.fill("#terminal-name-input", "Lead");
    await page.click("#terminal-modal-submit");
    await page.waitForSelector(".canvas-card", { timeout: 10_000 });
    const wsId = await page.evaluate(() => (window as any).__currentWorkspaceId as string);
    const lead = (await invoke(page, "terminal.list", { workspaceId: wsId }))[0];
    for (const n of ["A", "B", "C", "D"]) {
      await invoke(page, "terminal.write", { workspaceId: wsId, terminalId: lead.id, data: `calixto recruit "${n}" --command "echo up"\r` });
      await withTerminalDump(page, () => page.waitForSelector(`.canvas-card:has(.node-title:text-is("${n}"))`, { timeout: 30_000 }));
    }
    const nodes = (await invoke(page, "node.list", { workspaceId: wsId })) as Array<{ x: number; y: number; w: number; h: number }>;
    expect(nodes).toHaveLength(5);
    const gap = (a: (typeof nodes)[number], b: (typeof nodes)[number]) =>
      Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w), b.y - (a.y + a.h), a.y - (b.y + b.h));
    let worst = Infinity;
    for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) worst = Math.min(worst, gap(nodes[i]!, nodes[j]!));
    // "gap" negativo = sobreposição; 0 = grudado. Exige um respiro de verdade.
    expect(worst).toBeGreaterThanOrEqual(40);
  });

  it("o cabeçalho do agente não repete o nome em chips e o estado é uma pílula estilizada", { timeout: 60_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Cabecalho");
    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    await page.click('.nt-tab[data-nt-tab="agent"]');
    await page.click("#role-new");
    await page.fill("#role-new-name", "Developer");
    await page.fill("#role-new-prompt", "x");
    await page.click("#role-new-save");
    await page.click('.nt-tab[data-nt-tab="details"]');
    await page.fill("#terminal-name-input", "Developer");
    await page.click("#terminal-modal-submit");
    await page.waitForSelector('.canvas-card[data-kind="agent"]', { timeout: 15_000 });

    const header = page.locator('.canvas-card[data-kind="agent"] .node-header').first();
    expect(await header.locator(".node-title").first().textContent()).toContain("Developer");
    // o chip de responsabilidade igual ao nome fica escondido (antes: "Developer" + "DEVELOPER")
    expect(await header.locator(".agent-role-badge").first().isVisible()).toBe(false);

    // o estado tem fundo e ponto próprios, não é texto solto
    const pill = header.locator(".terminal-status-pill").first();
    expect((await pill.textContent())?.trim().length).toBeGreaterThan(0);
    const bg = await pill.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(bg).not.toBe("rgba(0, 0, 0, 0)");
    expect(await pill.evaluate((el) => getComputedStyle(el, "::before").content)).toBe('""');
  });

  it("o estado do agente reflete o que o terminal faz: trabalhando enquanto escreve, ocioso quando para", { timeout: 90_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Estado");
    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    await page.click('.nt-tab[data-nt-tab="agent"]');
    await page.click("#role-new");
    await page.fill("#role-new-name", "Pesquisa");
    await page.fill("#role-new-prompt", "x");
    await page.click("#role-new-save");
    await page.click('.nt-tab[data-nt-tab="details"]');
    await page.fill("#terminal-name-input", "Worker");
    // escreve a cada 0,4 s por ~12 s e depois para (o shell fica aberto, parado)
    await page.fill("#terminal-init-cmd-input", "1..30 | ForEach-Object { Write-Host ('tick' + $_); Start-Sleep -Milliseconds 400 }");
    await page.click("#terminal-modal-submit");
    const pill = '.canvas-card[data-kind="agent"] .terminal-status-pill';
    await page.waitForSelector(pill, { timeout: 15_000 });
    await page.waitForFunction((sel) => document.querySelector(sel)?.textContent === "trabalhando", pill, { timeout: 10_000 });
    // quando o processo para de escrever, vira ocioso
    await page.waitForFunction((sel) => document.querySelector(sel)?.textContent === "ocioso", pill, { timeout: 40_000 });
  });
});
