import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWorkspace, invoke as rawInvoke, launch, makeUserData, removeDir, waitUntil, type Running } from "./helpers.js";

async function invoke(page: Parameters<typeof rawInvoke>[0], method: string, params: unknown = {}): Promise<any> {
  const reply = await rawInvoke(page, method, params);
  if (!reply.ok) throw new Error(`${method}: ${reply.error.code} ${reply.error.message}`);
  return reply.result;
}

describe("Barra contextual do nó selecionado e conexões visíveis", () => {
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

  it("mostra contagem e lista dos nós conectados, destaca fios/nós ligados, renomeia, reinicia e apaga", { timeout: 90_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Contexto");

    for (const name of ["Alfa", "Beta", "Gama"]) {
      await page.click("#toolbar-add-terminal");
      await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
      await page.fill("#terminal-name-input", name);
      await page.click("#terminal-modal-submit");
      await waitUntil(async () => (await page.locator(`.canvas-card:has(.node-title:text-is("${name}"))`).count()) === 1, 15_000, `card ${name}`);
    }

    const wsId = await page.evaluate(() => (window as any).__currentWorkspaceId as string);
    const nodes = (await invoke(page, "node.list", { workspaceId: wsId })) as Array<{ id: string; payload: any }>;
    const id = (name: string) => nodes.find((n) => n.payload?.name === name)!.id;
    // Alfa fala com Beta e Gama; Gama NÃO fala com Beta
    await invoke(page, "connection.create", { workspaceId: wsId, from: id("Alfa"), to: id("Beta"), kind: "comm" });
    await invoke(page, "connection.create", { workspaceId: wsId, from: id("Alfa"), to: id("Gama"), kind: "comm" });
    await page.evaluate(() => (window as any).__reloadCanvas());
    await page.waitForSelector(".connections-layer path.connection-line");

    const card = (name: string) => page.locator(`.canvas-card[data-id="${id(name)}"]`);
    const bar = page.locator("#node-context-bar");

    // sem seleção: sem barra contextual
    await page.mouse.click(5, 5);
    expect(await bar.isVisible()).toBe(false);

    // selecionar Alfa: barra aparece, selo = 2, dois fios e dois nós destacados
    await card("Alfa").dispatchEvent("mousedown"); // a câmera acompanha o último nó criado: Alfa pode estar fora da janela
    await waitUntil(() => bar.isVisible(), 5_000, "barra contextual");
    expect(await page.locator("#node-context-git-badge").textContent()).toBe("2");
    expect(await page.locator(".connection-line.linked").count()).toBe(2);
    expect(await card("Beta").evaluate((el) => el.classList.contains("linked-peer"))).toBe(true);
    expect(await card("Gama").evaluate((el) => el.classList.contains("linked-peer"))).toBe(true);

    // lista de conexões
    await page.click('[data-node-action="links"]');
    const rows = page.locator("#node-links-popover .links-row");
    expect(await rows.count()).toBe(2);
    expect((await rows.allTextContents()).join("|")).toContain("Beta");
    await rows.filter({ hasText: "Gama" }).click();
    expect(await card("Gama").evaluate((el) => el.classList.contains("selected"))).toBe(true);
    // Gama só tem 1 conexão (Alfa): selo 1, Beta não está ligado a ela
    expect(await page.locator("#node-context-git-badge").textContent()).toBe("1");
    expect(await card("Beta").evaluate((el) => el.classList.contains("linked-peer"))).toBe(false);

    // renomear no próprio título
    await page.click('[data-node-action="rename"]');
    await page.keyboard.type("Gama Renomeada");
    await page.keyboard.press("Enter");
    await waitUntil(async () => {
      const list = (await invoke(page, "node.list", { workspaceId: wsId })) as Array<{ id: string; payload: any }>;
      return list.find((n) => n.id === id("Gama"))?.payload?.name === "Gama Renomeada";
    }, 10_000, "nome salvo");

    // reiniciar: troca o PTY
    const before = (await invoke(page, "node.list", { workspaceId: wsId })).find((n: any) => n.id === id("Gama")).payload.terminalId;
    await page.click('[data-node-action="restart"]');
    await waitUntil(async () => {
      const now = (await invoke(page, "node.list", { workspaceId: wsId })).find((n: any) => n.id === id("Gama")).payload.terminalId;
      return now && now !== before;
    }, 15_000, "terminal reiniciado");
    const live = (await invoke(page, "terminal.list", { workspaceId: wsId })) as Array<{ id: string }>;
    expect(live.some((t) => t.id === before)).toBe(false);

    // apagar remove nó e esconde a barra
    await page.click('[data-node-action="delete"]');
    await waitUntil(async () => ((await invoke(page, "node.list", { workspaceId: wsId })) as any[]).every((n) => n.id !== id("Gama")), 10_000, "nó apagado");
    expect(await bar.isVisible()).toBe(false);
  });
});
