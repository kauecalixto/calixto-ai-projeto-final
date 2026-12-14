import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWorkspace, launch, makeUserData, removeDir, type Running } from "./helpers.js";

describe("Trocar de projeto não trava a interface", () => {
  let running: Running;

  beforeEach(async () => {
    running = await launch(makeUserData(), process.env["OC_GL"] ? { CALIXTO_TERMINAL_RENDERER: "gpu" } : {});
  });

  afterEach(async () => {
    try {
      await running.app.close();
    } finally {
      removeDir(running.userData);
    }
  });

  const PER_WS = Number(process.env["OC_PER_WS"] ?? 8);

  async function addTerminal(command: string) {
    const { page } = running;
    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    await page.fill("#terminal-init-cmd-input", command);
    await page.click("#terminal-modal-submit");
    await page.waitForSelector("#terminal-create-modal", { state: "hidden", timeout: 8000 });
  }

  it("alternar entre dois projetos com vários terminais ativos", { timeout: 300_000 }, async () => {
    const { page } = running;
    for (const name of ["Alfa", "Beta"]) {
      await createWorkspace(page, name);
      for (let i = 0; i < PER_WS; i++) {
        // metade imprime sem parar; a outra metade já tem histórico (um bloco de linhas) e fica parada
        await addTerminal(i % 2 === 0 ? `while ($true) { '${name} saida ' + ('x' * 70); Start-Sleep -Milliseconds 100 }` : `1..400 | ForEach-Object { '${name} historico ' + $_ + ' ' + ('y' * 60) }`);
      }
      await page.waitForFunction((n) => document.querySelectorAll(".canvas-card[data-node-kind=terminal]").length >= n, PER_WS, { timeout: 30_000 });
      await page.waitForTimeout(2500);
    }

    await page.evaluate(() => {
      const w = window as any;
      w.__sw = { blocked: 0, maxTask: 0 };
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          w.__sw.blocked += e.duration;
          w.__sw.maxTask = Math.max(w.__sw.maxTask, e.duration);
        }
      }).observe({ entryTypes: ["longtask"] });
    });

    const cdp = process.env["OC_PROFILE"] ? await page.context().newCDPSession(page) : null;
    if (cdp) {
      await cdp.send("Profiler.enable");
      await cdp.send("Profiler.start");
    }
    const results: Array<{ to: string; untilTitleMs: number; untilCardsMs: number; blockedMs: number; maxTaskMs: number }> = [];
    for (let round = 0; round < 3; round++) {
      for (const name of ["Alfa", "Beta"]) {
        await page.evaluate(() => ((window as any).__sw = { blocked: 0, maxTask: 0 }));
        const t0 = Date.now();
        await page.locator(".workspace-item", { hasText: name }).first().click();
        await page.waitForFunction((n) => document.querySelector("[data-testid=title]")?.textContent === n, name, { timeout: 20_000 });
        const untilTitleMs = Date.now() - t0;
        await page.waitForFunction((n) => document.querySelectorAll(".canvas-card[data-node-kind=terminal]").length >= n, PER_WS, { timeout: 20_000 });
        const untilCardsMs = Date.now() - t0;
        await page.waitForTimeout(1500); // deixa o resto do trabalho pós-troca aparecer no relógio de tarefas longas
        const sw = await page.evaluate(() => (window as any).__sw as { blocked: number; maxTask: number });
        results.push({ to: name, untilTitleMs, untilCardsMs, blockedMs: Math.round(sw.blocked), maxTaskMs: Math.round(sw.maxTask) });
      }
    }
    if (cdp) {
      const { profile } = (await cdp.send("Profiler.stop")) as { profile: { nodes: Array<{ id: number; callFrame: { functionName: string; url: string; lineNumber: number } }>; samples: number[]; timeDeltas: number[] } };
      const self = new Map<number, number>();
      profile.samples.forEach((id, i) => self.set(id, (self.get(id) ?? 0) + (profile.timeDeltas[i] ?? 0)));
      const byFn = new Map<string, number>();
      for (const n of profile.nodes) {
        const key = `${n.callFrame.functionName || "(anon)"} ${n.callFrame.url.split("/").pop()}:${n.callFrame.lineNumber + 1}`;
        byFn.set(key, (byFn.get(key) ?? 0) + (self.get(n.id) ?? 0) / 1000);
      }
      // tempo inclusivo (a própria função + tudo que ela chamou), só das funções do app
      const byId = new Map(profile.nodes.map((n) => [n.id, n as typeof n & { children?: number[] }]));
      const total = (id: number): number => ((self.get(id) ?? 0) / 1000) + (byId.get(id)?.children ?? []).reduce((acc, c) => acc + total(c), 0);
      const inclusive = new Map<string, number>();
      for (const n of profile.nodes) {
        if (!n.callFrame.url.endsWith("app.js")) continue;
        const key = `${n.callFrame.functionName || "(anon)"} app.js:${n.callFrame.lineNumber + 1}`;
        inclusive.set(key, Math.max(inclusive.get(key) ?? 0, 0) + total(n.id));
      }
      console.log(["INCLUSIVE", ...[...inclusive.entries()].sort((a, b) => b[1] - a[1]).slice(0, 16).map(([k, v]) => `${Math.round(v)}ms ${k}`)].join(String.fromCharCode(10)));
      console.log(["PROFILE", ...[...byFn.entries()].sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k, v]) => `${Math.round(v)}ms ${k}`)].join(String.fromCharCode(10)));
    }
    console.log("SWITCH", JSON.stringify(results));
    const worst = (k: "untilCardsMs" | "blockedMs" | "maxTaskMs") => Math.max(...results.map((r) => r[k]));
    console.log("SWITCH-WORST", JSON.stringify({ untilCardsMs: worst("untilCardsMs"), blockedMs: worst("blockedMs"), maxTaskMs: worst("maxTaskMs") }));
    // Antes (8 terminais por projeto, mesma máquina): ~850 ms até a tela trocar, ~800 ms bloqueados, tarefa única de ~430 ms.
    // Causa: o espelho de texto invisível de cada terminal quebrava linha POR CARACTERE (1 px de largura) e o layout tocava ~1000 objetos duas vezes.
    expect(worst("maxTaskMs")).toBeLessThan(200);
    expect(worst("blockedMs")).toBeLessThan(400);
    expect(worst("untilCardsMs")).toBeLessThan(600);
  });
});
