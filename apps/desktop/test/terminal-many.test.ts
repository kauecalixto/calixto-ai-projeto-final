import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWorkspace, invoke, launch, makeUserData, removeDir, type Running } from "./helpers.js";
import { BUSY_LOOP, marca } from "./shell-cmds.ts";

describe("Muitos terminais ao mesmo tempo", () => {
  let running: Running;

  beforeEach(async () => {
    // OC_GL=1 mede o desenho por GPU (o que o app instalado usa); o padrão dos testes é o DOM, mais pesado
    running = await launch(makeUserData(), process.env["OC_GL"] ? { CALIXTO_TERMINAL_RENDERER: "gpu" } : {});
  });

  afterEach(async () => {
    try {
      await running.app.close();
    } finally {
      removeDir(running.userData);
    }
  });

  const COUNT = Number(process.env["OC_MANY"] ?? 24);

  async function addTerminal(command: string) {
    const { page } = running;
    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    await page.fill("#terminal-init-cmd-input", command);
    await page.click("#terminal-modal-submit");
    await page.waitForSelector("#terminal-create-modal", { state: "hidden", timeout: 8000 });
  }

  it(`${COUNT} terminais gerando saída continuam respondendo`, { timeout: 300_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Muitos");

    // antes o teto era de 8 por projeto e a criação falhava só com um código cru na barra de status
    for (let i = 0; i < COUNT; i++) await addTerminal(BUSY_LOOP);
    await page.waitForFunction((n) => document.querySelectorAll(".canvas-card[data-node-kind=terminal]").length >= n, COUNT, { timeout: 30_000 });

    await page.evaluate(() => {
      const w = window as any;
      w.__perf = { maxGap: 0, blocked: 0, frames: 0, last: performance.now() };
      const tick = () => {
        const now = performance.now();
        w.__perf.maxGap = Math.max(w.__perf.maxGap, now - w.__perf.last);
        w.__perf.last = now;
        w.__perf.frames++;
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) w.__perf.blocked += e.duration;
      }).observe({ entryTypes: ["longtask"] });
    });
    await page.waitForTimeout(8000);
    const perf = await page.evaluate(() => (window as any).__perf as { blocked: number; maxGap: number; frames: number });

    // um clique de verdade no meio da carga: quanto tempo até a interface reagir?
    const t0 = Date.now();
    await page.click("#toolbar-add-text");
    await page.waitForSelector(".canvas-card[data-node-kind=text]", { timeout: 20_000 });
    const clickMs = Date.now() - t0;
    console.log("MANY", JSON.stringify({ count: COUNT, blockedMs: Math.round(perf.blocked), maxFrameGapMs: Math.round(perf.maxGap), fps: Math.round(perf.frames / 8), clickMs }));

    // Antes (24 terminais, mesma máquina): ~8,7 s bloqueados em 8 s, 6 quadros/s e ~8,6 s para um clique responder.
    expect(perf.blocked).toBeLessThan(2_000);
    expect(clickMs).toBeLessThan(3_000);
    expect(perf.frames / 8).toBeGreaterThan(20);
  });

  it("ao atingir o limite de terminais o usuário recebe um aviso claro e o modal continua aberto", { timeout: 180_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Limite");
    const wsId = await page.evaluate(() => (window as any).__currentWorkspaceId as string);
    // enche o projeto pelo daemon (sem passar pela interface): o teto por projeto é 32
    let created = 0;
    for (; created < 40; created++) {
      const reply = await invoke(page, "terminal.create", { workspaceId: wsId, shell: "powershell" });
      if (!reply.ok) {
        expect(reply.error.code).toBe("LIMIT_EXCEEDED");
        break;
      }
    }
    expect(created).toBeGreaterThanOrEqual(24); // antes o teto era 8
    expect(created).toBeLessThan(40);

    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    await page.click("#terminal-modal-submit");
    await page.waitForSelector(".toast.error", { timeout: 8000 });
    expect(await page.locator(".toast.error").first().textContent()).toMatch(/Limite de terminais atingido/);
    expect(await page.locator("#terminal-create-modal:not([hidden])").count()).toBe(1);
  });

  it("o texto de todos os terminais continua chegando, inclusive dos que estão em segundo plano", { timeout: 300_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Segundo plano");
    // mais terminais que o orçamento de GPU: os primeiros ficam em segundo plano quando o último é criado
    const total = 14;
    for (let i = 1; i <= total; i++) await addTerminal(marca(i));
    for (let i = 1; i <= total; i++) {
      await page.waitForFunction((tag) => [...document.querySelectorAll(".canvas-terminal-screen")].some((el) => (el.textContent ?? "").includes(tag)), `MARCA-${i}-42`, { timeout: 30_000 });
    }
  });
});
