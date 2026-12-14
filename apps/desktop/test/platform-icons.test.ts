import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWorkspace, launch, makeUserData, removeDir, type Running } from "./helpers.js";

describe("Ícones de macOS e Linux (platform-icons.js)", () => {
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

  it("só liga fora do Windows; em macOS e Linux nenhum emoji sobra à vista (viraria quadrado)", { timeout: 60_000 }, async () => {
    const { page } = running;
    expect(await page.evaluate(() => (window as any).calixtoUnixIcons.active)).toBe(process.platform !== "win32");
    await createWorkspace(page, "Icones");
    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });

    const visibleEmoji = await page.evaluate(() => {
      const found: string[] = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const parent = n.parentElement;
        if (!parent || parent.closest(".xterm, textarea, input, script, style, .uico, [data-no-icons]")) continue;
        const m = (n.nodeValue ?? "").match(/[\u{1F300}-\u{1FAFF}☀-➿]/gu);
        if (m) found.push(...m);
      }
      return found;
    });
    if (process.platform !== "win32") {
      // nenhum texto de interface diz "Windows" onde não faz sentido, e o que só existe no Windows (WSL) some
      const options = await page.locator("#terminal-env-select option").allTextContents();
      expect(options[0]).toBe(`Local (${process.platform === "darwin" ? "macOS" : "Linux"})`);
      expect(await page.locator(".win-only").first().evaluate((el) => getComputedStyle(el).display)).toBe("none");
    }
    if (process.platform === "win32") expect(visibleEmoji.length).toBeGreaterThan(0); // o Windows continua com os símbolos de sempre
    else expect(visibleEmoji, `símbolos soltos: ${visibleEmoji.join(" ")}`).toEqual([]);
  });

  it("troca cada símbolo conhecido por um SVG, guarda o texto original escondido e não toca em terminal, campo de texto nem símbolo desconhecido", async () => {
    const { page } = running;
    const r = await page.evaluate(() => {
      const root = document.createElement("div");
      root.innerHTML =
        '<p id="a">\u{1F4C1} Pasta ⚡ rápido ✦ → ●</p><div class="xterm"><span id="t">\u{1F4C1}</span></div><textarea id="x">\u{1F4C1}</textarea><p id="d">tema \u{1F9DB} escuro</p>';
      document.body.append(root);
      (window as any).calixtoUnixIcons.apply(root);
      const q = (s: string) => root.querySelector(s) as HTMLElement;
      const out = {
        svgs: q("#a").querySelectorAll("svg").length,
        duotone: q("#a").querySelectorAll("svg .f").length === 1 && q("#a").querySelectorAll("svg .s").length === 2,
        textoOriginal: q("#a").textContent,
        escondido: getComputedStyle(q("#a .uico-glyph")).position,
        terminal: q("#t").textContent,
        campo: (q("#x") as HTMLTextAreaElement).value,
        enfeiteSumiu: q("#d").textContent,
        simboloComum: q("#a").textContent?.includes("→") && q("#a").textContent?.includes("●"),
      };
      root.remove();
      return out;
    });
    expect(r.svgs).toBe(3); // 📁 ⚡ ✦
    expect(r.duotone).toBe(true); // a pasta tem o preenchimento suave; o raio é sólido
    expect(r.textoOriginal).toContain("\u{1F4C1}");
    expect(r.textoOriginal).toContain("Pasta");
    expect(r.escondido).toBe("absolute");
    expect(r.terminal).toBe("\u{1F4C1}"); // a tela do terminal nunca é alterada
    expect(r.campo).toBe("\u{1F4C1}");
    expect(r.enfeiteSumiu).toBe("tema  escuro"); // enfeite sem equivalente some em vez de virar quadrado
    expect(r.simboloComum).toBe(true); // → e ● existem em qualquer fonte: ficam
  });

  it("texto que o app escreve depois também é trocado (menus, cartões, avisos)", { timeout: 30_000 }, async () => {
    const { page } = running;
    if (process.platform === "win32") return; // o observador só roda fora do Windows
    const n = await page.evaluate(async () => {
      const el = document.createElement("span");
      el.id = "dinamico";
      document.body.append(el);
      el.textContent = "\u{1F680}";
      await new Promise((r) => setTimeout(r, 200));
      return el.querySelectorAll("svg").length;
    });
    expect(n).toBe(1);
  });
});
