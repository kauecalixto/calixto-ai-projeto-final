import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWorkspace, invoke, launch, makeUserData, removeDir, waitUntil, type Running } from "./helpers.js";


/** True when the whole element is inside the visible canvas area (what the user can actually see). */
async function fullyVisible(page: import("playwright-core").Page, selector: string): Promise<boolean> {
  const box = await page.locator(selector).first().boundingBox();
  const viewport = await page.locator("#viewport").boundingBox();
  if (!box || !viewport) return false;
  return box.x >= viewport.x - 1 && box.y >= viewport.y - 1 && box.x + box.width <= viewport.x + viewport.width + 1 && box.y + box.height <= viewport.y + viewport.height + 1;
}

describe("Layout dos nós (: novos nós nascem ao lado, nunca por cima)", () => {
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

  it("nós criados pelo dock não se sobrepõem", { timeout: 60_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Layout");

    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    await page.click("#terminal-modal-submit");
    await page.waitForSelector(".canvas-card", { timeout: 10_000 });
    await page.click("[data-testid=add-note]");
    await page.click("#toolbar-add-portal");
    await page.click("#toolbar-add-filetree");
    await page.click("#toolbar-add-text");
    await page.waitForFunction(() => document.querySelectorAll(".canvas-card").length >= 5, null, { timeout: 15_000 });

    // O último nó criado tem que estar inteiro na área visível (a câmera acompanha o que nasce).
    // (espera por condição, não por tempo fixo: sob carga da máquina a câmera demora mais para assentar)
    await waitUntil(() => fullyVisible(page, '.canvas-card[data-kind="text"]'), 15_000, "último nó criado à vista");

    const wsId = await page.evaluate(() => (window as any).__currentWorkspaceId as string);
    const reply = await invoke(page, "node.list", { workspaceId: wsId });
    if (!reply.ok) throw new Error(reply.error.message);
    const nodes = reply.result as Array<{ id: string; kind: string; x: number; y: number; w: number; h: number }>;
    expect(nodes.length).toBeGreaterThanOrEqual(5);

    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i]!;
        const b = nodes[j]!;
        const overlap = a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
        expect(overlap, `${a.kind} e ${b.kind} se sobrepõem`).toBe(false);
      }
    }
  });
});
