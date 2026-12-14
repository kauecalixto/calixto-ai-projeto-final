import { execFileSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWorkspace, launch, makeUserData, removeDir, type Running } from "./helpers.js";

/** Só roda se o CLI existir nesta máquina (não inventa agente): testa o programa REAL dentro do terminal do app. */
const has = (cmd: string): boolean => {
  try {
    execFileSync("where.exe", [cmd], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};

// Abrir e fechar o claude de verdade a cada rodada da suíte fez o Claude Code desligar o próprio renderer fullscreen nesta máquina
// (ele conta "não terminou de iniciar" quando o processo é morto cedo). Por isso só roda sob pedido.
const enabled = process.env.OC_REAL_CHAT === "1";

describe("Agentes reais no terminal (claude e agy)", () => {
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

  /** Abre um terminal que já nasce rodando `cmd` e devolve o texto e as cores RGB que o xterm desenhou. */
  async function runAgent(cmd: string, ready: RegExp) {
    const { page } = running;
    await createWorkspace(page, `Real ${cmd}`);
    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    // pasta do repositório (já confiável para o claude): evita o aviso de confiança de pasta nova e não mexe na config dele
    await page.fill("#terminal-init-cmd-input", `Set-Location C:/Users/kaues/source/repos/calixto-ai; ${cmd}`);
    await page.click("#terminal-modal-submit");
    const snap = () =>
      page.evaluate(() => {
        const rows = document.querySelector(".xterm-rows");
        const colors = new Map<string, number>();
        for (const span of rows?.querySelectorAll("span") ?? []) {
          const c = getComputedStyle(span).color; // truecolor vem inline; paleta ANSI vem de classe
          if (c !== "rgb(204, 204, 204)" && span.textContent?.trim()) colors.set(c, (colors.get(c) ?? 0) + 1);
        }
        return { text: rows?.textContent ?? "", colors: Object.fromEntries(colors) };
      });
    const deadline = Date.now() + 60_000;
    let last = await snap();
    while (Date.now() < deadline && !ready.test(last.text)) {
      await page.waitForTimeout(500);
      last = await snap();
    }
    await page.waitForTimeout(4000); // deixa a animação/primeiro quadro colorido terminar
    last = await snap();
    if (process.env.OC_SHOT) await page.screenshot({ path: `${process.env.OC_SHOT}-${cmd}.png` });
    return last;
  }

  it.skipIf(!enabled || !has("claude"))("Claude Code real abre, desenha a interface e usa a cor laranja da marca", { timeout: 120_000 }, async () => {
    const out = await runAgent("claude", /\? for shortcuts|bypass permissions|Try "/i);
    console.log("CLAUDE texto:", out.text.slice(0, 400).replace(/\s+/g, " "));
    console.log("CLAUDE cores:", JSON.stringify(out.colors));
    expect(out.text).toMatch(/\? for shortcuts|bypass permissions|Try "/i);
    // laranja da marca do Claude: rgb(215,119,87) / rgb(217,119,87)
    expect(Object.keys(out.colors).some((c) => /^rgb\(21[5-9], 1[12]\d, 8\d\)$/.test(c))).toBe(true);
  });

  it.skipIf(!enabled || !has("agy"))("Antigravity (agy) real abre e desenha a interface colorida", { timeout: 120_000 }, async () => {
    const out = await runAgent("agy", /Antigravity CLI[\s\S]*for shortcuts/);
    console.log("AGY texto:", out.text.slice(0, 400).replace(/\s+/g, " "));
    console.log("AGY cores:", JSON.stringify(out.colors));
    expect(out.text.trim().length).toBeGreaterThan(20);
    // azul da marca do Antigravity (ex.: título 138,180,248): canal azul bem acima do vermelho
    const blues = Object.keys(out.colors).filter((c) => {
      const [r, , b] = (c.match(/\d+/g) ?? []).map(Number);
      return r !== undefined && b !== undefined && b > r + 60;
    });
    expect(blues.length).toBeGreaterThan(3);
  });
});
