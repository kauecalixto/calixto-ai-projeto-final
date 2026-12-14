import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWorkspace, invoke as rawInvoke, launch, makeUserData, removeDir, type Running } from "./helpers.js";

async function invoke(page: Parameters<typeof rawInvoke>[0], method: string, params: unknown = {}): Promise<any> {
  const reply = await rawInvoke(page, method, params);
  if (!reply.ok) throw new Error(`${method}: ${reply.error.code} ${reply.error.message}`);
  return reply.result;
}

describe("Criar desenhando uma área no canvas", () => {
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

  const drag = async (page: Running["page"], x1: number, y1: number, x2: number, y2: number) => {
    await page.mouse.move(x1, y1);
    await page.mouse.down();
    await page.mouse.move((x1 + x2) / 2, (y1 + y2) / 2, { steps: 4 });
    await page.mouse.move(x2, y2, { steps: 4 });
    await page.mouse.up();
  };
  const worldRect = (page: Running["page"], x1: number, y1: number, x2: number, y2: number) =>
    page.evaluate(
      ({ x1, y1, x2, y2 }) => {
        const vp = document.querySelector("#viewport")!.getBoundingClientRect();
        const m = new DOMMatrixReadOnly(getComputedStyle(document.querySelector("#world")!).transform);
        const zoom = m.a || 1;
        return { x: (x1 - vp.left - m.e) / zoom, y: (y1 - vp.top - m.f) / zoom, w: (x2 - x1) / zoom, h: (y2 - y1) / zoom };
      },
      { x1, y1, x2, y2 },
    );

  it("arrastar numa área vazia abre a paleta e a nota nasce exatamente no retângulo", { timeout: 60_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Desenho");
    const wsId = await page.evaluate(() => (window as any).__currentWorkspaceId as string);
    const vp = (await page.locator("#viewport").boundingBox())!;
    const [x1, y1, x2, y2] = [vp.x + 360, vp.y + 220, vp.x + 700, vp.y + 420];

    await drag(page, x1, y1, x2, y2);
    await page.waitForSelector("#draw-palette", { timeout: 5000 });
    expect(await page.locator("#draw-palette .draw-opt").count()).toBe(6);
    expect(await page.locator(".marquee-rect.draft").getAttribute("data-size")).toMatch(/^\d+ × \d+$/);

    const want = await worldRect(page, x1, y1, x2, y2);
    await page.locator('#draw-palette .draw-opt[data-kind="note"]').click();
    await page.waitForSelector('.canvas-card[data-node-kind="note"]', { timeout: 8000 });
    expect(await page.locator("#draw-palette").count()).toBe(0);
    expect(await page.locator(".marquee-rect").count()).toBe(0);

    const nodes = (await invoke(page, "node.list", { workspaceId: wsId })) as Array<{ kind: string; x: number; y: number; w: number; h: number }>;
    const note = nodes.find((n) => n.kind === "note")!;
    for (const [got, exp] of [[note.x, want.x], [note.y, want.y], [note.w, want.w], [note.h, want.h]] as const) expect(Math.abs(got - exp)).toBeLessThanOrEqual(1);
  });

  it("a opção Terminal cria um terminal com o tamanho desenhado", { timeout: 60_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Desenho2");
    const wsId = await page.evaluate(() => (window as any).__currentWorkspaceId as string);
    const vp = (await page.locator("#viewport").boundingBox())!;
    await drag(page, vp.x + 300, vp.y + 200, vp.x + 760, vp.y + 520);
    const want = await worldRect(page, vp.x + 300, vp.y + 200, vp.x + 760, vp.y + 520);
    await page.locator('#draw-palette .draw-opt[data-kind="terminal"]').click();
    await page.waitForSelector('.canvas-card[data-node-kind="terminal"]', { timeout: 15_000 });
    const nodes = (await invoke(page, "node.list", { workspaceId: wsId })) as Array<{ kind: string; w: number; h: number }>;
    const term = nodes.find((n) => n.kind === "terminal")!;
    expect(Math.abs(term.w - want.w)).toBeLessThanOrEqual(1);
    expect(Math.abs(term.h - want.h)).toBeLessThanOrEqual(1);
  });

  it("Esc dispensa; área pequena e clique simples não abrem paleta nem deixam retângulo seguindo o mouse", { timeout: 60_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Desenho3");
    const vp = (await page.locator("#viewport").boundingBox())!;
    await drag(page, vp.x + 300, vp.y + 200, vp.x + 600, vp.y + 400);
    await page.waitForSelector("#draw-palette");
    await page.keyboard.press("Escape");
    expect(await page.locator("#draw-palette").count()).toBe(0);
    expect(await page.locator(".marquee-rect").count()).toBe(0);

    await drag(page, vp.x + 300, vp.y + 200, vp.x + 340, vp.y + 230); // pequena demais
    expect(await page.locator("#draw-palette").count()).toBe(0);

    // clique simples e depois só mover o mouse: antes surgia um retângulo grudado no cursor
    await page.mouse.move(vp.x + 500, vp.y + 300);
    await page.mouse.down();
    await page.mouse.up();
    await page.mouse.move(vp.x + 700, vp.y + 450, { steps: 5 });
    expect(await page.locator(".marquee-rect").count()).toBe(0);
  });

  it("arrastar sobre nós seleciona (sem paleta); mover o canvas é Alt+arrastar, não o arrasto simples", { timeout: 60_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Desenho4");
    const wsId = await page.evaluate(() => (window as any).__currentWorkspaceId as string);
    const vp = (await page.locator("#viewport").boundingBox())!;
    await drag(page, vp.x + 400, vp.y + 250, vp.x + 700, vp.y + 450);
    await page.locator('#draw-palette .draw-opt[data-kind="note"]').click();
    await page.waitForSelector('.canvas-card[data-node-kind="note"]');

    await drag(page, vp.x + 380, vp.y + 230, vp.x + 740, vp.y + 480); // envolve a nota
    expect(await page.locator("#draw-palette").count()).toBe(0);
    await page.waitForSelector(".canvas-card.multi-selected", { timeout: 5000 });

    const cam = () => page.evaluate(() => getComputedStyle(document.querySelector("#world")!).transform);
    const before = await cam();
    await drag(page, vp.x + 150, vp.y + 600, vp.x + 250, vp.y + 650); // vazio, arrasto simples: não move
    await page.keyboard.press("Escape");
    expect(await cam()).toBe(before);
    await page.keyboard.down("Alt");
    await drag(page, vp.x + 150, vp.y + 600, vp.x + 250, vp.y + 650);
    await page.keyboard.up("Alt");
    expect(await cam()).not.toBe(before);
    void wsId;
  });
});
