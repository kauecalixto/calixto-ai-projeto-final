import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { launch, makeUserData, removeDir, type Running } from "./helpers.js";

/**
 * Layout das Configurações medido no app real, em vários tamanhos de janela: o modal cabe na janela, a barra lateral e a
 * área principal têm proporção equilibrada, nada transborda na horizontal, rótulos e controles não se sobrepõem, as
 * descrições não quebram em linhas demais e selects, campos e botões não ficam espremidos.
 * CALIXTO_LAYOUT_SHOTS=<pasta> grava uma captura de cada tamanho para conferência visual.
 */
const SIZES: ReadonlyArray<readonly [number, number]> = [[1920, 1080], [1440, 900], [1280, 800], [1024, 700], [800, 600], [720, 480]]; // 720x480 é o menor tamanho que a janela do app aceita (minWidth/minHeight)
const TABS = ["language", "look", "terminal", "skills", "usage", "data"] as const;

let running: Running | null = null;
afterEach(async () => {
  if (!running) return;
  try {
    await running.app.close();
  } finally {
    removeDir(running.userData);
    running = null;
  }
});

interface Report {
  readonly win: { w: number; h: number };
  readonly card: { left: number; top: number; right: number; bottom: number; w: number };
  readonly navW: number;
  readonly navBottom: number;
  readonly panesTop: number;
  readonly panesW: number;
  readonly panesOverflowX: number;
  readonly rowOverlaps: string[];
  readonly narrowControls: string[];
  readonly clippedButtons: string[];
  readonly longDescriptions: string[];
  readonly textColW: number[];
  readonly navOverlapsPanes: boolean;
}

/** Roda dentro da página: mede o painel visível da aba aberta. */
const MEASURE = `(() => {
  const r = (el) => el.getBoundingClientRect();
  const card = r(document.querySelector(".settings-card"));
  const nav = r(document.querySelector(".settings-nav"));
  const panesEl = document.querySelector(".settings-panes");
  const panes = r(panesEl);
  const pane = document.querySelector(".settings-pane:not([hidden])");
  const rows = [...pane.querySelectorAll(".settings-row")].filter((x) => x.offsetParent !== null);
  const overlaps = [], narrow = [], clipped = [], longDesc = [], textW = [];
  const label = (el) => (el.querySelector("strong")?.textContent ?? el.id ?? "?").trim().slice(0, 40);
  for (const row of rows) {
    const text = row.querySelector(".settings-text");
    const ctrl = [...row.children].find((c) => c !== text && c.offsetParent !== null);
    if (text && text.querySelector("small")) textW.push(Math.round(r(text).width)); // só linhas com descrição (um rótulo curto encolhe ao conteúdo)
    if (text && ctrl) {
      const a = r(text), b = r(ctrl);
      const sameRow = a.top < b.bottom - 4 && b.top < a.bottom - 4;
      if (sameRow && a.right > b.left + 1 && a.left < b.right - 1) overlaps.push(label(row));
    }
  }
  for (const c of pane.querySelectorAll("select, input[type=text], input[type=number], input[type=password], textarea")) {
    if (c.offsetParent === null) continue;
    const w = r(c).width;
    if (w < 150 && !c.classList.contains("lang-input-sm") && !c.classList.contains("settings-input")) narrow.push((c.id || c.className) + ":" + Math.round(w));
  }
  for (const b of pane.querySelectorAll("button")) {
    if (b.offsetParent === null) continue;
    const h = r(b).height;
    if (b.scrollWidth > b.clientWidth + 1 || h > 44) clipped.push((b.id || b.textContent.trim()).slice(0, 30) + ":" + Math.round(h));
  }
  for (const s of pane.querySelectorAll(".settings-text small, .lang-card-head small")) {
    if (s.offsetParent === null) continue;
    const lh = parseFloat(getComputedStyle(s).lineHeight) || 16;
    const lines = Math.round(r(s).height / lh);
    if (lines > 3) longDesc.push(lines + "x " + s.textContent.trim().slice(0, 40));
  }
  return {
    win: { w: innerWidth, h: innerHeight },
    card: { left: card.left, top: card.top, right: card.right, bottom: card.bottom, w: card.width },
    navW: nav.width, navBottom: nav.bottom, panesTop: panes.top, panesW: panes.width, panesOverflowX: panesEl.scrollWidth - panesEl.clientWidth,
    rowOverlaps: overlaps, narrowControls: narrow, clippedButtons: clipped, longDescriptions: longDesc, textColW: textW,
    navOverlapsPanes: nav.left < panes.right - 1 && panes.left < nav.right - 1 && nav.top < panes.bottom - 1 && panes.top < nav.bottom - 1,
  };
})()`;

describe("Configurações: layout em vários tamanhos de janela", () => {
  for (const tab of TABS) {
    it(`aba ${tab}: cabe na janela, proporção equilibrada, sem sobreposição nem controles espremidos`, { timeout: 120_000 }, async () => {
      running = await launch(makeUserData());
      const { app, page } = running;
      await page.click("[data-testid=open-settings]");
      await page.waitForSelector("#settings-modal:not([hidden])");
      await page.click(`.settings-tab[data-settings-tab="${tab}"]`);
      await page.waitForSelector(`.settings-pane[data-settings-pane="${tab}"]:not([hidden])`);
      if (tab === "language") await page.waitForFunction(() => (document.getElementById("lang-provider") as HTMLSelectElement | null)?.value !== "", undefined, { timeout: 10_000 });
      const shots = process.env.CALIXTO_LAYOUT_SHOTS;
      if (shots) mkdirSync(shots, { recursive: true });

      const lines: string[] = [];
      for (const [w, h] of SIZES) {
        await app.evaluate(({ BrowserWindow }, [cw, ch]) => BrowserWindow.getAllWindows()[0]!.setContentSize(cw!, ch!), [w, h]);
        await page.waitForFunction(([cw]) => Math.abs(window.innerWidth - (cw as number)) <= 2, [w], { timeout: 5000 });
        await page.waitForTimeout(150);
        const m = (await page.evaluate(MEASURE)) as Report;
        lines.push(`${w}x${h}: card ${Math.round(m.card.w)}px, nav ${Math.round(m.navW)}px, panes ${Math.round(m.panesW)}px, texto min ${Math.min(...m.textColW, 9999)}px, ${JSON.stringify({ o: m.rowOverlaps, n: m.narrowControls, b: m.clippedButtons, d: m.longDescriptions })}`);
        if (shots) await page.screenshot({ path: join(shots, `settings-${tab}-${w}x${h}.png`) });

        // 1) o modal nunca passa dos limites da janela
        expect.soft(m.card.left, `${w}x${h}: esquerda`).toBeGreaterThanOrEqual(0);
        expect.soft(m.card.top, `${w}x${h}: topo`).toBeGreaterThanOrEqual(0);
        expect.soft(m.card.right, `${w}x${h}: direita`).toBeLessThanOrEqual(m.win.w + 0.5);
        expect.soft(m.card.bottom, `${w}x${h}: base`).toBeLessThanOrEqual(m.win.h + 0.5);
        // 2) em telas grandes o modal é largo, mas com largura máxima e margens
        if (w >= 1280) expect.soft(m.card.w, `${w}x${h}: modal largo`).toBeGreaterThanOrEqual(900);
        if (w >= 1920) expect.soft(m.card.w, `${w}x${h}: largura máxima`).toBeLessThanOrEqual(1200);
        if (w >= 1024) expect.soft(m.win.w - m.card.w, `${w}x${h}: margens`).toBeGreaterThanOrEqual(32);
        // 3) barra lateral e conteúdo equilibrados (a barra nunca passa de ~30% e o conteúdo nunca é menor que 320px)
        expect.soft(m.navOverlapsPanes, `${w}x${h}: barra sobre o conteúdo`).toBe(false);
        expect.soft(m.panesOverflowX, `${w}x${h}: rolagem horizontal`).toBeLessThanOrEqual(1);
        const stacked = m.navW > m.card.w * 0.6; // janela estreita: a barra vira uma faixa de abas acima do conteúdo
        if (stacked) {
          expect.soft(m.navBottom, `${w}x${h}: faixa de abas acima do conteúdo`).toBeLessThanOrEqual(m.panesTop + 1);
          expect.soft(m.panesW, `${w}x${h}: conteúdo`).toBeGreaterThanOrEqual(m.card.w * 0.85);
        } else {
          expect.soft(m.navW / m.card.w, `${w}x${h}: barra lateral`).toBeLessThanOrEqual(0.3);
          expect.soft(m.panesW, `${w}x${h}: conteúdo`).toBeGreaterThanOrEqual(w >= 1024 ? 640 : 480);
        }
        if (w >= 1024) expect.soft(stacked, `${w}x${h}: barra lateral lado a lado`).toBe(false);
        // 4) nada sobreposto, nada espremido, nada cortado
        expect.soft(m.rowOverlaps, `${w}x${h}: rótulo sobre controle`).toEqual([]);
        expect.soft(m.clippedButtons, `${w}x${h}: botão comprimido`).toEqual([]);
        if (w >= 800) expect.soft(m.narrowControls, `${w}x${h}: campo estreito`).toEqual([]);
        // 5) descrições legíveis: coluna de texto larga e no máximo 3 linhas (em telas médias e grandes)
        if (w >= 1024) {
          expect.soft(Math.min(...m.textColW), `${w}x${h}: coluna de texto`).toBeGreaterThanOrEqual(300);
          expect.soft(m.longDescriptions, `${w}x${h}: descrição em linhas demais`).toEqual([]);
        }
      }
      process.stdout.write(`[layout ${tab}]\n  ${lines.join("\n  ")}\n`);
    });
  }

  it("a barra lateral continua funcional em janela pequena: todas as abas abrem e a rolagem fica no conteúdo", { timeout: 120_000 }, async () => {
    running = await launch(makeUserData());
    const { app, page } = running;
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setContentSize(720, 480));
    await page.waitForFunction(() => window.innerWidth <= 722, undefined, { timeout: 5000 });
    await page.click("[data-testid=open-settings]");
    await page.waitForSelector("#settings-modal:not([hidden])");
    const tabs = await page.locator(".settings-tab").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.settingsTab ?? ""));
    expect(tabs.length).toBeGreaterThanOrEqual(6);
    for (const t of tabs) {
      await page.locator(`.settings-tab[data-settings-tab="${t}"]`).scrollIntoViewIfNeeded();
      await page.click(`.settings-tab[data-settings-tab="${t}"]`);
      await page.waitForSelector(`.settings-pane[data-settings-pane="${t}"]:not([hidden])`);
      const box = await page.locator(".settings-card").boundingBox();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(722);
      expect(box!.y + box!.height).toBeLessThanOrEqual(482);
    }
    // o botão Fechar continua alcançável
    await page.click("#settings-close");
    await page.waitForSelector("#settings-modal", { state: "hidden" });
  });
});
