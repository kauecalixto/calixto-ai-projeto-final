import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWorkspace, launch, makeUserData, removeDir, type Running } from "./helpers.js";

describe("Terminal com TUI que repinta a tela o tempo todo (Claude/agy pensando)", () => {
  let running: Running;

  beforeEach(async () => {
    // modo padrão do produto (GPU), não o modo DOM que os outros testes usam para ler cores
    running = await launch(makeUserData(), { CALIXTO_TERMINAL_RENDERER: "auto" });
  });

  afterEach(async () => {
    try {
      await running.app.close();
    } finally {
      removeDir(running.userData);
    }
  });

  it("repintar 28 linhas coloridas a cada 40 ms por 5 s quase não bloqueia a interface", { timeout: 120_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "TUI");
    await page.evaluate(() => {
      const w = window as any;
      w.__p = { gaps: [] as number[], blocked: 0, last: performance.now() };
      const tick = () => {
        const n = performance.now();
        w.__p.gaps.push(n - w.__p.last);
        w.__p.last = n;
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      new PerformanceObserver((l) => l.getEntries().forEach((e) => (w.__p.blocked += e.duration))).observe({ entryTypes: ["longtask"] });
    });
    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    await page.fill(
      "#terminal-init-cmd-input",
      "$e=[char]27; $sw=[Diagnostics.Stopwatch]::StartNew(); $i=0; while($sw.ElapsedMilliseconds -lt 9000){ $i++; $s=\"$e[H\"; 1..28 | % { $s += \"$e[38;2;$((($_*9+$i*7)%255));119;87m\" + ('█' * (($_+$i)%50)) + \"$e[0m text $i line $_ \" + (' ' * 30) + \"$e[K`r`n\" }; [Console]::Out.Write($s); Start-Sleep -Milliseconds 40 }",
    );
    await page.click("#terminal-modal-submit");
    await page.waitForTimeout(2500);
    await page.evaluate(() => {
      (window as any).__p.gaps.length = 0;
      (window as any).__p.blocked = 0;
    });
    await page.waitForTimeout(5000);
    const r = await page.evaluate(() => {
      const p = (window as any).__p;
      return { blocked: p.blocked as number, max: Math.max(...(p.gaps as number[])), frames: (p.gaps as number[]).length };
    });
    console.log("TUIPERF", JSON.stringify(r));
    // Antes (mesma máquina): ~1100 ms bloqueados em 5 s e travadas de ~180 ms, por regravar o espelho de texto inteiro.
    expect(r.blocked).toBeLessThan(400);
    expect(r.max).toBeLessThan(120);
  });
});
