import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWorkspace, launch, makeUserData, removeDir, type Running } from "./helpers.js";

describe("Catálogo de presets moderno", () => {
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

  it("mostra cartões com estado real de instalação, busca e contador; papéis vazios explicam o que fazer", { timeout: 60_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Presets");
    await page.click("#btn-presets-roles");
    await page.waitForSelector("#presets-list .pr-card", { timeout: 15_000 });
    const total = await page.locator("#presets-list .pr-card").count();
    expect(total).toBeGreaterThanOrEqual(3);

    // todo cartão sai de "Verificando…" para um estado de verdade
    await page.waitForFunction(() => ![...document.querySelectorAll("#presets-list .pr-status")].some((s) => s.classList.contains("checking")), undefined, { timeout: 20_000 });
    const states = await page.locator("#presets-list .pr-status").evaluateAll((els) => els.map((e) => e.className.replace("pr-status", "").trim()));
    expect(states.every((s) => ["ok", "missing", "custom"].includes(s))).toBe(true);
    // o contador bate com os cartões marcados como instalados
    const installed = states.filter((s) => s === "ok").length;
    expect(await page.locator(".pr-counter").textContent()).toBe(`${installed} de ${total} instalados`);

    // cada cartão tem avatar, comando e ação
    const first = page.locator("#presets-list .pr-card").first();
    expect((await first.locator(".pr-avatar").textContent())?.length).toBe(1);
    expect(await first.locator(".pr-cmd").count()).toBe(1);

    // busca filtra
    const name = (await first.locator(".pr-name").textContent())!;
    await page.fill(".pr-search", "zzz-nao-existe");
    expect(await page.locator("#presets-list .pr-card:visible").count()).toBe(0);
    await page.fill(".pr-search", name.slice(0, 4));
    expect(await page.locator("#presets-list .pr-card:visible").count()).toBeGreaterThanOrEqual(1);

    // papéis: nenhum criado => mensagem útil, não uma lista falsa
    await page.click("#tab-roles-btn");
    await page.waitForSelector("#roles-list .pr-empty, #roles-list .pr-card", { timeout: 10_000 });
    expect(await page.locator("#roles-list").textContent()).toContain("Nenhuma responsabilidade ainda");
  });

  it("cria preset personalizado pelo botão, mostra no catálogo, recusa comando perigoso e permite excluir", { timeout: 60_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Presets");
    await page.click("#btn-presets-roles");
    await page.waitForSelector("#presets-list .pr-card", { timeout: 15_000 });
    const before = await page.locator("#presets-list .pr-card").count();
    expect(await page.locator("#custom-preset-form").isVisible()).toBe(false);

    // o botão abre o formulário
    await page.click("#btn-new-custom-preset");
    expect(await page.locator("#custom-preset-form").isVisible()).toBe(true);

    // vazio: mensagem e nada criado
    await page.click("#cp-save");
    expect(await page.locator("#cp-error").textContent()).toContain("nome");

    // comando perigoso: o servidor recusa e a tela mostra o motivo
    await page.fill("#cp-name", "Perigoso");
    await page.fill("#cp-exec", "node; calc");
    await page.click("#cp-save");
    await page.waitForFunction(() => !document.getElementById("cp-error")!.hidden, undefined, { timeout: 10_000 });
    expect(await page.locator("#cp-error").textContent()).toMatch(/Não foi possível salvar/);
    expect(await page.locator("#presets-list .pr-card").count()).toBe(before);

    // argumento perigoso também
    await page.fill("#cp-exec", "node");
    await page.fill("#cp-args", "a&calc");
    await page.click("#cp-save");
    await page.waitForFunction(() => /Não foi possível salvar/.test(document.getElementById("cp-error")!.textContent ?? ""), undefined, { timeout: 10_000 });
    expect(await page.locator("#presets-list .pr-card").count()).toBe(before);

    // válido: fecha o formulário e o cartão aparece com o comando e a etiqueta
    await page.fill("#cp-name", "Meu node");
    await page.fill("#cp-desc", "Mostra a versão");
    await page.fill("#cp-args", "-v");
    await page.click("#cp-save");
    await page.waitForFunction((n) => document.querySelectorAll("#presets-list .pr-card").length === n + 1, before, { timeout: 10_000 });
    expect(await page.locator("#custom-preset-form").isVisible()).toBe(false);
    const card = page.locator("#presets-list .pr-card", { hasText: "Meu node" });
    expect(await card.locator(".pr-cmd").textContent()).toBe("node -v");
    expect(await card.locator(".pr-chip").textContent()).toBe("Personalizado");
    expect(await card.locator(".pr-use").isEnabled()).toBe(true);

    // sobrevive a fechar e reabrir o modal (vem do banco, não da tela)
    await page.click("#pr-modal-close");
    await page.click("#btn-presets-roles");
    await page.waitForSelector("#presets-list .pr-card", { timeout: 15_000 });
    expect(await page.locator("#presets-list .pr-card", { hasText: "Meu node" }).count()).toBe(1);

    // excluir
    page.once("dialog", (d) => void d.accept());
    await page.locator("#presets-list .pr-card", { hasText: "Meu node" }).locator(".pr-delete").click();
    await page.waitForFunction((n) => document.querySelectorAll("#presets-list .pr-card").length === n, before, { timeout: 10_000 });
    expect(await page.locator("#presets-list .pr-card", { hasText: "Meu node" }).count()).toBe(0);
  });

  it("o preset criado abre um terminal e RODA o comando (42 só aparece se o node executar 6*7)", { timeout: 90_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Presets");
    await page.click("#btn-presets-roles");
    await page.waitForSelector("#presets-list .pr-card", { timeout: 15_000 });
    await page.click("#btn-new-custom-preset");
    await page.fill("#cp-name", "Calculadora node");
    await page.fill("#cp-exec", "node");
    await page.fill("#cp-args", "-p 6*7");
    await page.click("#cp-save");
    const card = page.locator("#presets-list .pr-card", { hasText: "Calculadora node" });
    await card.waitFor({ timeout: 10_000 });
    expect(await card.locator(".pr-cmd").textContent()).toBe("node -p 6*7");
    await card.locator(".pr-use").click();
    const rows = '.canvas-card:has(.node-title:text-is("Calculadora node")) .xterm-rows';
    await page.waitForSelector(rows, { timeout: 30_000 });
    const lines = page.locator(`${rows} > div`);
    await expect
      .poll(async () => (await lines.allTextContents()).map((l) => l.trim()).includes("42"), { timeout: 45_000, interval: 500 })
      .toBe(true);
  });

  it("o cartão 'Executável Personalizado' abre o formulário em vez de ficar travado", { timeout: 60_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Presets");
    await page.click("#btn-presets-roles");
    await page.waitForSelector("#presets-list .pr-card", { timeout: 15_000 });
    const generic = page.locator("#presets-list .pr-card", { hasText: "Executável Personalizado" });
    const btn = generic.locator(".pr-use");
    expect(await btn.isEnabled()).toBe(true);
    expect(await btn.textContent()).toBe("Criar preset…");
    expect(await generic.locator(".pr-delete").count()).toBe(0); // o genérico não se exclui
    await btn.click();
    expect(await page.locator("#custom-preset-form").isVisible()).toBe(true);

    // caminho com barra invertida do Windows é aceito
    await page.fill("#cp-name", "App do Windows");
    await page.fill("#cp-exec", "C:\\Windows\\System32\\whoami.exe");
    await page.click("#cp-save");
    await page.waitForSelector('#presets-list .pr-card:has-text("App do Windows")', { timeout: 10_000 });
    expect(await page.locator("#presets-list .pr-card", { hasText: "App do Windows" }).locator(".pr-cmd").textContent()).toBe("C:\\Windows\\System32\\whoami.exe");
  });
});
