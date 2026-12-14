import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWorkspace, launch, makeUserData, removeDir, type Running } from "./helpers.js";

describe("Nós especiais: Modo coordenador, Portal, Árvore de arquivos, Notas e Texto", () => {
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

  it("cria nós de Texto, Portal, FileTree, Nota com Markdown e Terminal Coordenador com Recrutamento", { timeout: 35_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Projeto Coordenador Teste");

    // 1. Adicionar nó de Texto Livre via dock
    await page.click("#toolbar-add-text");
    await page.waitForSelector('.canvas-card[data-kind="text"]', { timeout: 8000 });

    const textNodes = page.locator('.canvas-card[data-kind="text"]');
    expect(await textNodes.count()).toBeGreaterThanOrEqual(1);

    // 2. Adicionar nó de Portal via dock
    await page.click("#toolbar-add-portal");
    await page.waitForSelector(".canvas-card.portal-card", { timeout: 8000 });

    const portalNodes = page.locator(".canvas-card.portal-card");
    expect(await portalNodes.count()).toBeGreaterThanOrEqual(1);

    // 3. Adicionar nó de FileTree via dock
    await page.click("#toolbar-add-filetree");
    await page.waitForSelector(".canvas-card.filetree-card", { timeout: 8000 });

    const fileNodes = page.locator(".canvas-card.filetree-card");
    expect(await fileNodes.count()).toBeGreaterThanOrEqual(1);

    // 4. Adicionar nó de Nota com Markdown e testar alternância Raw/Preview
    await page.click("[data-testid=add-note]");
    await page.waitForSelector(".canvas-card.sticky-note", { timeout: 8000 });

    const noteNode = page.locator(".canvas-card.sticky-note").last();
    expect(await noteNode.count()).toBe(1);

    // Digita Markdown na nota
    const textarea = noteNode.locator("textarea.note-textarea");
    await textarea.fill("# Titulo\n**Negrito**");

    // Alterna para Preview
    const previewBtn = noteNode.locator(".note-mode-btn:has-text('Preview')");
    await previewBtn.click();
    await page.waitForTimeout(200);

    const previewDiv = noteNode.locator(".note-preview");
    expect(await previewDiv.isVisible()).toBe(true);
    const previewHtml = await previewDiv.innerHTML();
    expect(previewHtml).toContain("<h1>Titulo</h1>");
    expect(previewHtml).toContain("<strong>Negrito</strong>");

    // 5. Criar Terminal com Modo coordenador ativo
    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });

    await page.fill("#terminal-name-input", "Lead Coordenador #1");
    // Marcar checkbox do Modo coordenador
    const coordinatorCheckbox = page.locator("#terminal-coordinator-checkbox");
    await coordinatorCheckbox.check();

    await page.click("#terminal-modal-submit");
    await page.waitForSelector(".canvas-card.is-coordinator", { timeout: 10000 });

    // Verificar se o card foi renderizado com classe is-coordinator e badge 👑 Coordenador
    const coordinatorCard = page.locator(".canvas-card.is-coordinator");
    expect(await coordinatorCard.count()).toBeGreaterThanOrEqual(1);

    const badge = coordinatorCard.locator(".coordinator-badge");
    expect(await badge.count()).toBeGreaterThanOrEqual(1);
    expect(await badge.first().textContent()).toContain("Coordenador");

    // Verificar botão de recruit
    const recruitBtn = coordinatorCard.locator(".coordinator-recruit-btn");
    expect(await recruitBtn.count()).toBeGreaterThanOrEqual(1);

    // 6. Testar recrutamento pelo coordenador
    await recruitBtn.first().click();
    await page.waitForTimeout(2000);

    // Deve ter criado um recruit subordinado e conectado via cabo
    const recruitCard = page.locator('.canvas-card:has-text("Recruit #1")');
    expect(await recruitCard.count()).toBeGreaterThanOrEqual(1);

    // Conexões no SVG
    const connections = page.locator(".connections-layer path.connection-line");
    expect(await connections.count()).toBeGreaterThanOrEqual(1);
  });
});
