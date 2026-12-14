import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWorkspace, launch, makeUserData, removeDir, type Running } from "./helpers.js";
import { manyLines } from "./shell-cmds.ts";

describe("Roda do mouse: rola o conteúdo sob o cursor, não o canvas", () => {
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

  it("sobre o terminal rola o histórico e o canvas fica parado; sobre o vazio o canvas anda", { timeout: 90_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Roda");
    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    await page.fill("#terminal-init-cmd-input", manyLines(300, 0, ["FIM", "-ROLAGEM"]));
    await page.click("#terminal-modal-submit");
    await page.waitForFunction(() => (document.querySelector(".canvas-terminal-screen")?.textContent ?? "").includes("FIM-ROLAGEM"), undefined, { timeout: 30_000 });
    await page.waitForTimeout(1500);
    const state = () =>
      page.evaluate(() => ({
        cam: (document.querySelector("#world") as HTMLElement).style.transform,
        term: document.querySelector(".xterm-viewport")!.scrollTop,
      }));

    const box = (await page.locator(".xterm").first().boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const before = await state();
    await page.mouse.wheel(0, -400);
    await page.waitForTimeout(500);
    const after = await state();
    expect(after.term).toBeLessThan(before.term); // o histórico rolou
    expect(after.cam).toBe(before.cam); // e o canvas não se mexeu

    // sobre o fundo vazio a roda continua movendo o canvas
    const vp = (await page.locator("#viewport").boundingBox())!;
    await page.mouse.move(vp.x + vp.width - 40, vp.y + vp.height - 40);
    const cam0 = (await state()).cam;
    await page.mouse.wheel(0, 300);
    await page.waitForTimeout(500);
    expect((await state()).cam).not.toBe(cam0);
  });
});
