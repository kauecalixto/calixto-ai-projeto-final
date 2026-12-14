import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWorkspace, launch, makeUserData, removeDir, type Running } from "./helpers.js";
import { manyLines } from "./shell-cmds.ts";

describe("Desempenho do terminal com saída grande", () => {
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

  it("8 mil linhas não travam a interface e terminam em tempo razoável", { timeout: 180_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Perf");

    // Mede, na própria página, o maior intervalo entre quadros e o tempo total bloqueado por tarefas longas.
    await page.evaluate(() => {
      const w = window as any;
      w.__perf = { maxGap: 0, blocked: 0, last: performance.now() };
      const tick = () => {
        const now = performance.now();
        w.__perf.maxGap = Math.max(w.__perf.maxGap, now - w.__perf.last);
        w.__perf.last = now;
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) w.__perf.blocked += e.duration;
      }).observe({ entryTypes: ["longtask"] });
    });

    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    await page.fill("#terminal-init-cmd-input", manyLines(8000, 60, ["FIM", "-DA-SAIDA"]));
    const started = Date.now();
    await page.click("#terminal-modal-submit");
    await page.waitForFunction(() => (document.querySelector(".canvas-terminal-screen")?.textContent ?? "").includes("FIM-DA-SAIDA"), undefined, { timeout: 150_000 });
    const elapsed = Date.now() - started;
    const perf = await page.evaluate(() => ({ ...(window as any).__perf, mirror: document.querySelector(".canvas-terminal-screen")!.textContent!.length }));
    console.log("PERF", JSON.stringify({ elapsedMs: elapsed, maxFrameGapMs: Math.round(perf.maxGap), blockedMs: Math.round(perf.blocked), mirrorChars: perf.mirror }));
    // Antes da otimização (mesma máquina): ~28 s, trava de ~900 ms e ~4,5 s bloqueados. Margens largas para não ser frágil.
    expect(elapsed).toBeLessThan(14_000);
    expect(perf.blocked).toBeLessThan(2_500);
    // o texto guardado/espelhado é só a cauda, não cresce sem limite
    expect(perf.mirror).toBeLessThanOrEqual(200_000);
  });
});
