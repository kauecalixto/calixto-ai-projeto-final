import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWorkspace, invoke, launch, makeUserData, removeDir, type Running } from "./helpers.js";

describe("Modal Novo Terminal ()", () => {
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

  it("preset preenche nome/comando, Shell fica sem comando e sem monitorar, e o usuário cria a própria responsabilidade", { timeout: 60_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Modal");

    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    // Nada vem escolhido nem preenchido
    expect(await page.locator(".quickstart-card.active").count()).toBe(0);
    expect(await page.inputValue("#terminal-name-input")).toBe("");
    expect(await page.inputValue("#terminal-init-cmd-input")).toBe("");
    await page.click('.quickstart-card[data-preset="claude"]');
    expect(await page.inputValue("#terminal-name-input")).toBe("Claude Code");
    expect(await page.inputValue("#terminal-init-cmd-input")).toBe("claude");
    expect(await page.isChecked("#terminal-monitor-checkbox")).toBe(true);

    await page.click('.quickstart-card[data-preset="shell"]');
    expect(await page.inputValue("#terminal-init-cmd-input")).toBe("");
    expect(await page.isChecked("#terminal-monitor-checkbox")).toBe(false);

    // Aba Agente: nenhuma responsabilidade vem escolhida; o usuário cria a sua.
    // A CSP bloqueia style="..." no HTML: as bolinhas precisam ter cor vinda da folha de estilo
    await page.click('.nt-tab[data-nt-tab="look"]');
    expect(await page.locator('.swatch[data-color="#ff453a"]').evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(255, 69, 58)");
    await page.click('.nt-tab[data-nt-tab="agent"]');
    expect(await page.locator(".role-row.selected").count()).toBe(0);
    await page.click("#role-new");
    await page.fill("#role-new-name", "Revisão de segurança");
    await page.fill("#role-new-prompt", "Procure vulnerabilidades e liste por severidade.");
    await page.click("#role-new-save");
    expect(await page.locator(".role-row.selected strong").textContent()).toBe("Revisão de segurança");
    // Persistida no daemon (role.list devolve com custom=true), não só na tela.
    const listed = await invoke(page, "role.list");
    const persisted = listed.ok ? listed.result.filter((r: { custom?: boolean }) => r.custom).map((r: { name: string }) => r.name) : [];
    expect(persisted).toEqual(["Revisão de segurança"]);

    // Preset de IA + responsabilidade própria => nó de agente com o nome do papel.
    await page.click('.quickstart-card[data-preset="claude"]');
    await page.click('.nt-tab[data-nt-tab="agent"]');
    await page.locator(".role-row", { hasText: "Revisão de segurança" }).click();
    await page.click('.nt-tab[data-nt-tab="details"]');
    await page.fill("#terminal-init-cmd-input", "");
    await page.click("#terminal-modal-submit");
    await page.waitForSelector("#terminal-create-modal", { state: "hidden", timeout: 8000 });
    await page.waitForSelector(".canvas-card[data-node-kind=agent]", { timeout: 10_000 });
    expect(await page.locator(".canvas-card[data-node-kind=agent]").count()).toBe(1);
  });

  it("aparência (ícone, cor, tema) chega ao nó e a lista só traz as responsabilidades do usuário", { timeout: 60_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Aparencia");

    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });

    await page.click('.nt-tab[data-nt-tab="agent"]');
    // Nenhum agente/responsabilidade pronto: a lista começa vazia e sem filtro "Padrão"
    expect(await page.locator(".role-row").count()).toBe(0);
    expect(await page.locator(".role-filter").count()).toBe(0);
    await page.click("#role-new");
    await page.fill("#role-new-name", "Só minha");
    await page.click("#role-new-save");
    // a lista é recarregada do daemon depois de salvar: espera em vez de ler no mesmo instante (era fonte de falha intermitente)
    await expect.poll(() => page.locator(".role-row strong").allTextContents(), { timeout: 8000 }).toEqual(["Só minha"]);

    await page.click('.nt-tab[data-nt-tab="look"]');
    await page.click('.icon-cell[data-icon="🛡"]');
    await page.click('.swatch[data-color="#ff453a"]');
    await page.click('.theme-card[data-theme="light"]');
    await page.click("#terminal-modal-submit");
    // responsabilidade escolhida => o nó nasce como agente (antes virava terminal comum e a função se perdia)
    await page.waitForSelector(".canvas-card[data-node-kind=agent]", { timeout: 10_000 });

    const card = page.locator(".canvas-card[data-node-kind=agent]");
    expect(await card.locator(".node-icon").first().textContent()).toBe("🛡");
    expect(await card.evaluate((el) => (el as HTMLElement).style.getPropertyValue("--node-accent"))).toBe("#ff453a");
  });
});
