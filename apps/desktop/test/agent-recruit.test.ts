import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWorkspace, invoke as rawInvoke, launch, makeUserData, removeDir, waitUntil, type Running, withTerminalDump } from "./helpers.js";

/** Same as the helper, but throws on an error reply and returns just the result. */
async function invoke(page: Parameters<typeof rawInvoke>[0], method: string, params: unknown = {}): Promise<{ result: any }> {
  const reply = await rawInvoke(page, method, params);
  if (!reply.ok) throw new Error(`${method}: ${reply.error.code} ${reply.error.message}`);
  return { result: reply.result };
}


/** True when the whole element is inside the visible canvas area (what the user can actually see). */
async function fullyVisible(page: import("playwright-core").Page, selector: string): Promise<boolean> {
  const box = await page.locator(selector).first().boundingBox();
  const viewport = await page.locator("#viewport").boundingBox();
  if (!box || !viewport) return false;
  return box.x >= viewport.x - 1 && box.y >= viewport.y - 1 && box.x + box.width <= viewport.x + viewport.width + 1 && box.y + box.height <= viewport.y + viewport.height + 1;
}

describe("Um agente cria terminais pela CLI dentro do app real", () => {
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

  it("`calixto recruit` digitado num terminal do app faz aparecer, sem recarregar, um nó com terminal vivo e fio", { timeout: 60_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Recrutamento E2E");

    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    await page.fill("#terminal-name-input", "Lead");
    await page.click("#terminal-modal-submit");
    await page.waitForSelector(".canvas-card", { timeout: 10000 });

    const wsId = await page.evaluate(() => (window as any).__currentWorkspaceId as string);
    const listed = await invoke(page, "terminal.list", { workspaceId: wsId });
    const lead = (listed.result as Array<{ id: string }>)[0]!;

    // O agente "digita" o comando no próprio terminal, exatamente como o Claude Code faria.
    await invoke(page, "terminal.write", {
      workspaceId: wsId,
      terminalId: lead.id,
      data: 'calixto recruit "E2E Scout" --command "echo E2E-SCOUT-UP"\r',
    });

    await withTerminalDump(page, () => page.waitForSelector('.canvas-card[data-kind="agent"]:has-text("E2E Scout")', { timeout: 30_000 }));
    // O nó que o agente criou tem que estar À VISTA, não escondido fora da tela.
    await waitUntil(() => fullyVisible(page, '.canvas-card[data-kind="agent"]:has-text("E2E Scout")'), 10_000, "nó recrutado visível na tela");
    await waitUntil(
      async () => (await page.locator(".connections-layer path.connection-line").count()) >= 1,
      10_000,
      "fio comm Lead → E2E Scout",
    );

    const after = await invoke(page, "terminal.list", { workspaceId: wsId });
    const terms = after.result as Array<{ id: string; state: string }>;
    expect(terms.length).toBe(2);
    expect(terms.every((t) => t.state === "running")).toBe(true);

    const nodes = (await invoke(page, "node.list", { workspaceId: wsId })).result as Array<{ payload: any }>;
    const scout = nodes.find((n) => n.payload?.name === "E2E Scout");
    expect(scout?.payload?.terminalId).toBeTruthy();
    await waitUntil(
      async () => {
        const sb = await invoke(page, "terminal.scrollback", { workspaceId: wsId, terminalId: scout!.payload.terminalId });
        return (sb.result as { data: string }).data.includes("E2E-SCOUT-UP");
      },
      15_000,
      "saída do comando do recruit",
    );
  });
});
