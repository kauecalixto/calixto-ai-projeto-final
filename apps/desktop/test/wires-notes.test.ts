import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWorkspace, invoke as rawInvoke, launch, makeUserData, removeDir, waitUntil, type Running } from "./helpers.js";

async function invoke(page: Parameters<typeof rawInvoke>[0], method: string, params: unknown = {}): Promise<any> {
  const reply = await rawInvoke(page, method, params);
  if (!reply.ok) throw new Error(`${method}: ${reply.error.code} ${reply.error.message}`);
  return reply.result;
}

describe("Fios de nota compartilhada não viram teia", () => {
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

  it("fios de/para nota ficam apagados, os de agente normais; selecionar a nota acende os dela", { timeout: 90_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Teia");
    for (const name of ["A", "B", "C"]) {
      await page.click("#toolbar-add-terminal");
      await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
      await page.fill("#terminal-name-input", name);
      await page.click("#terminal-modal-submit");
      await waitUntil(async () => (await page.locator(`.canvas-card:has(.node-title:text-is("${name}"))`).count()) === 1, 15_000, `card ${name}`);
    }
    const wsId = await page.evaluate(() => (window as any).__currentWorkspaceId as string);
    const nodes = (await invoke(page, "node.list", { workspaceId: wsId })) as Array<{ id: string; payload: any }>;
    const byName = (n: string) => nodes.find((x) => x.payload?.name === n)!;
    const note = await invoke(page, "node.add", { workspaceId: wsId, kind: "note", x: -300, y: -300, w: 280, h: 220, payload: { text: "diretrizes" } });
    for (const n of ["A", "B", "C"]) await invoke(page, "connection.create", { workspaceId: wsId, from: note.id, to: byName(n).id, kind: "ref", directed: false });
    await invoke(page, "connection.create", { workspaceId: wsId, from: byName("A").id, to: byName("B").id, kind: "comm", directed: false });
    await page.evaluate(() => (window as any).__reloadCanvas());
    await waitUntil(async () => (await page.locator(".connections-layer path.connection-line").count()) === 4, 10_000, "4 fios");

    const alpha = (sel: string) =>
      page.locator(sel).first().evaluate((el) => {
        const m = getComputedStyle(el).stroke.match(/rgba?\(([^)]+)\)/)![1]!.split(",").map((v) => parseFloat(v));
        return m[3] ?? 1;
      });
    expect(await page.locator(".connections-layer path.note-wire").count()).toBe(3);
    expect(await alpha(".connections-layer path.note-wire")).toBeLessThanOrEqual(0.25);
    expect(await alpha(".connections-layer path.connection-line:not(.note-wire)")).toBeGreaterThanOrEqual(0.6);

    // selecionar a nota acende os fios dela (azul, opaco)
    await page.locator('.canvas-card[data-node-kind="note"]').first().evaluate((el) => {
      for (const type of ["mousedown", "mouseup", "click"]) el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 }));
    });
    await waitUntil(async () => (await page.locator(".connections-layer path.note-wire.linked").count()) === 3, 5000, "fios da nota acesos");
    const stroke = await page.locator(".connections-layer path.note-wire.linked").first().evaluate((el) => getComputedStyle(el).stroke);
    expect(stroke).toBe("rgb(59, 155, 255)");
  });
});
