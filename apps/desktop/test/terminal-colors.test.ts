import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWorkspace, launch, makeUserData, removeDir, type Running } from "./helpers.js";
import { ANSI_PALETTE, TRUECOLOR_ORANGE } from "./shell-cmds.ts";

describe("Cores do terminal (Claude laranja, agy azul)", () => {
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

  it("cor truecolor impressa antes do nó existir chega ao xterm com a cor, não em texto puro", { timeout: 60_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Cores");
    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    // O comando roda ao nascer: a saída colorida chega junto da criação do nó. A palavra é montada em tempo de execução
    // para que o eco do comando (que pode quebrar linha) não case com ela.
    await page.fill("#terminal-init-cmd-input", TRUECOLOR_ORANGE);
    await page.click("#terminal-modal-submit");

    // O renderer DOM do xterm põe a cor RGB no style do span que contém o texto.
    const colored = await page.waitForFunction(
      () => {
        for (const span of document.querySelectorAll(".xterm-rows span")) {
          if (span.textContent?.includes("LARANJA") && (span as HTMLElement).style.color) return (span as HTMLElement).style.color;
        }
        return null;
      },
      undefined,
      { timeout: 30_000 },
    );
    expect(await colored.jsonValue()).toBe("rgb(217, 119, 87)");
  });

  it("cores de paleta ANSI (verde, vermelho) são aplicadas de verdade, apesar da CSP que bloqueia <style> injetado", { timeout: 60_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Paleta");
    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    await page.fill("#terminal-init-cmd-input", ANSI_PALETTE);
    await page.click("#terminal-modal-submit");
    const colorOf = (word: string) =>
      page.waitForFunction(
        (w) => {
          const span = [...document.querySelectorAll(".xterm-rows span")].find((s) => s.textContent === w);
          return span ? getComputedStyle(span).color : null;
        },
        word,
        { timeout: 20_000 },
      ).then((h) => h.jsonValue());
    // Campbell: brightGreen #16c60c e brightRed #e74856 (PowerShell usa as versões "bright" para Green/Red)
    expect(await colorOf("VERDE")).toBe("rgb(22, 198, 12)");
    expect(await colorOf("VERMELHO")).toBe("rgb(231, 72, 86)");
  });

  it("tamanho da fonte do terminal vem do <style> do xterm e também precisa valer", { timeout: 60_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Fonte");
    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    await page.click("#terminal-modal-submit");
    await page.waitForSelector(".xterm-rows span", { timeout: 15_000 });
    expect(await page.locator(".xterm-rows").first().evaluate((el) => getComputedStyle(el).fontSize)).toBe("13px");
  });

  it("tema escuro padrão é grafite com texto #cccccc e o tema Claro de verdade fica branco", { timeout: 60_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Temas");
    const create = async (name: string, theme?: string) => {
      await page.click("#toolbar-add-terminal");
      await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
      await page.fill("#terminal-name-input", name);
      if (theme) {
        await page.click('.nt-tab[data-nt-tab="look"]');
        await page.click(`.theme-card[data-theme="${theme}"]`);
      }
      await page.click("#terminal-modal-submit");
      await page.waitForSelector(`.canvas-card:has(.node-title:text-is("${name}")) .xterm-rows span`, { timeout: 15_000 });
    };
    const look = (name: string) =>
      page.locator(`.canvas-card:has(.node-title:text-is("${name}"))`).evaluate((card) => ({
        bg: getComputedStyle(card.querySelector(".xterm-viewport")!).backgroundColor,
        fg: getComputedStyle(card.querySelector(".xterm-rows")!).color,
      }));
    await create("Escuro");
    expect(await look("Escuro")).toEqual({ bg: "rgb(28, 28, 31)", fg: "rgb(204, 204, 204)" });
    await create("Claro", "light");
    expect(await look("Claro")).toEqual({ bg: "rgb(255, 255, 255)", fg: "rgb(31, 35, 40)" });
  });
});
