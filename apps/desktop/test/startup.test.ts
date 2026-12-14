import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { launch, makeUserData, removeDir, type Running } from "./helpers.js";

/**
 * Animação de abertura no app real. Prova: (1) só aparece quando pedida (testes de interface não a veem), (2) cobre o carregamento
 * desde o primeiro quadro, (3) some sozinha quando o app está pronto, nunca antes, sem deixar rastro e sem bloquear a tela,
 * (4) não segura a abertura além do mínimo da cena, (5) movimento reduzido encurta e tira o movimento.
 * Capturas: CALIXTO_DEMO_SHOTS=<pasta>.
 */
let running: Running | null = null;
afterEach(async () => {
  const r = running;
  running = null;
  if (r) {
    try {
      await r.app.close();
    } catch {
      // ignore
    }
    removeDir(r.userData);
  }
});
const shotDir = process.env["CALIXTO_DEMO_SHOTS"] ?? "";
const shot = async (r: Running, name: string) => {
  if (!shotDir) return;
  mkdirSync(shotDir, { recursive: true });
  await r.page.screenshot({ path: join(shotDir, `abertura-${name}.png`) }).catch(() => undefined);
};

describe("Animação de abertura", () => {
  it("sem CALIXTO_SPLASH (testes de interface) não há abertura animada", { timeout: 60_000 }, async () => {
    running = await launch(makeUserData());
    expect(await running.page.locator("#startup").count()).toBe(0);
    await running.page.reload();
    await running.page.waitForSelector("body[data-ready=true]", { state: "attached", timeout: 30_000 });
    expect(await running.page.locator("#startup").count()).toBe(0);
  });

  it("com a abertura: cobre o carregamento, some quando o app está pronto e não deixa rastro", { timeout: 90_000 }, async () => {
    running = await launch(makeUserData(), { CALIXTO_SPLASH: "1" });
    const { page } = running;
    expect(page.url()).toContain("splash=1");
    await page.reload();
    await page.waitForSelector("#startup", { state: "attached", timeout: 10_000 });
    const t0 = Date.now();
    // a cena é a mesma marca da despedida, com os pontos de luz saindo dela
    expect((await page.locator("#startup .farewell-title").textContent())?.trim()).toBe("Calixto AI");
    expect((await page.locator("#startup .farewell-sub").textContent())?.trim()).toBe("Preparando seu espaço de trabalho…");
    expect(await page.locator("#startup .farewell-orb").count()).toBeGreaterThan(3);
    // cobre a tela inteira e já nasce opaca (não mostra o app meio carregado por baixo)
    const box = await page.locator("#startup").evaluate((e) => {
      const r = e.getBoundingClientRect();
      const cs = getComputedStyle(e);
      return { w: r.width, h: r.height, opacity: cs.opacity, z: cs.zIndex, vw: innerWidth, vh: innerHeight };
    });
    expect(box.w).toBe(box.vw);
    expect(box.h).toBe(box.vh);
    expect(Number(box.z)).toBeGreaterThan(9000);
    // sequência de quadros da cena (cada captura leva algumas dezenas de ms)
    for (const [i, ms] of [[1, 150], [2, 250], [3, 250], [4, 250], [5, 250], [6, 300]] as const) {
      await page.waitForTimeout(ms);
      await shot(running, `quadro-${i}`);
    }
    // some sozinha: o app já está pronto quando a abertura sai (nunca antes) e nada fica na tela
    await page.waitForSelector("#startup", { state: "detached", timeout: 15_000 });
    const shown = Date.now() - t0;
    expect(await page.locator("body[data-ready=true]").count()).toBe(1);
    expect(await page.evaluate(() => document.body.classList.contains("farewell-on"))).toBe(false);
    expect(shown).toBeGreaterThan(1000); // teve o tempo mínimo da cena (1,2 s)
    expect(shown).toBeLessThan(6000); // e não prendeu a abertura
    // e o app está utilizável por baixo: o clique chega no campo de novo projeto
    await page.fill("#new-name", "depois da abertura");
    expect(await page.inputValue("#new-name")).toBe("depois da abertura");
    process.stdout.write(`[abertura] visível por ${shown} ms\n`);
  });

  it("movimento reduzido: sem pontos nem anéis e bem mais curta", { timeout: 90_000 }, async () => {
    running = await launch(makeUserData(), { CALIXTO_SPLASH: "1" });
    const { page } = running;
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.reload();
    await page.waitForSelector("#startup", { state: "attached", timeout: 10_000 });
    const t0 = Date.now();
    expect(await page.locator("#startup").getAttribute("data-reduced")).toBe("true");
    expect(await page.locator("#startup .farewell-orb, #startup .farewell-ring").count()).toBe(0);
    await shot(running, "3-movimento-reduzido");
    await page.waitForSelector("#startup", { state: "detached", timeout: 10_000 });
    expect(Date.now() - t0).toBeLessThan(2500);
  });
});
