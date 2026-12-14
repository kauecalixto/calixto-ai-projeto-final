import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWorkspace, launch, makeUserData, removeDir, type Running } from "./helpers.js";

describe("Contador de terminais e ícones de marca nos cards", () => {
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

  it("cards do Claude (laranja) e do Antigravity (azul) usam o glifo de marca; o contador acompanha os terminais abertos", { timeout: 90_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Marcas");
    expect(await page.locator("#terminal-count").textContent()).toBe("0 terminais abertos");

    const create = async (preset: string) => {
      await page.click("#toolbar-add-terminal");
      await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
      await page.click(`.quickstart-card[data-preset="${preset}"]`);
      await page.fill("#terminal-init-cmd-input", ""); // sem rodar a CLI de verdade: o ícone vem do modelo do preset
      await page.click("#terminal-modal-submit");
    };

    await create("claude");
    await page.waitForSelector(".canvas-card[data-node-kind=agent] .node-icon.brand-claude", { timeout: 15_000 });
    expect(await page.locator("#terminal-count").textContent()).toBe("1 terminal aberto");
    await create("antigravity");
    await page.waitForSelector(".canvas-card[data-node-kind=agent] .node-icon.brand-agy", { timeout: 15_000 });
    await page.waitForFunction(() => document.querySelector("#terminal-count")?.textContent === "2 terminais abertos", undefined, { timeout: 15_000 });

    const claude = page.locator(".node-icon.brand-claude").first();
    expect(await claude.textContent()).toBe("✺");
    expect(await claude.evaluate((el) => getComputedStyle(el).color)).toBe("rgb(217, 119, 87)");
    const agy = page.locator(".node-icon.brand-agy").first();
    expect(await agy.textContent()).toBe("✦");
    expect(await agy.evaluate((el) => getComputedStyle(el).color)).toBe("rgb(76, 141, 246)");
  });
});
