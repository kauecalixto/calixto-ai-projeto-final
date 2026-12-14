import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { launch, makeUserData, removeDir, type Running } from "./helpers.js";

describe("Anéis de consumo no rodapé", () => {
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

  it("os três anéis ficam numa linha só, dentro da barra lateral, mesmo com 100%", async () => {
    const { page } = running;
    const r = await page.evaluate(() => {
      const box = document.getElementById("usage-rings")!;
      box.hidden = false;
      box.replaceChildren();
      for (const [brand, pct] of [["claude", "100%"], ["codex", "100%"], ["antigravity", "100%"]] as const) {
        const b = document.createElement("button");
        b.className = `usage-ring brand-${brand}`;
        b.innerHTML = `<span class="usage-ring-wrap"><svg class="usage-ring-svg" viewBox="0 0 36 36" width="30" height="30"><circle cx="18" cy="18" r="15" fill="none" stroke-width="3.5"/></svg></span><span class="usage-pct">${pct}</span>`;
        box.append(b);
      }
      const rings = [...box.querySelectorAll<HTMLElement>(".usage-ring")].map((e) => e.getBoundingClientRect());
      const outer = box.getBoundingClientRect();
      return {
        tops: new Set(rings.map((x) => Math.round(x.top))).size,
        dentro: rings.every((x) => x.left >= outer.left - 0.5 && x.right <= outer.right + 0.5),
        larguras: rings.map((x) => Math.round(x.width)),
        altura: Math.round(outer.height),
      };
    });
    expect(r.tops, `larguras ${r.larguras}`).toBe(1); // todos na mesma linha
    expect(r.dentro).toBe(true);
    expect(r.altura).toBeLessThan(45); // uma linha de anéis, não duas
  });
});
