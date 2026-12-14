import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWorkspace, invoke as rawInvoke, launch, makeUserData, removeDir, waitUntil, type Running } from "./helpers.js";

async function invoke(page: Parameters<typeof rawInvoke>[0], method: string, params: unknown = {}): Promise<any> {
  const reply = await rawInvoke(page, method, params);
  if (!reply.ok) throw new Error(`${method}: ${reply.error.code} ${reply.error.message}`);
  return reply.result;
}

describe("Configurações do aplicativo", () => {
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

  it("abre pelo botão e por Ctrl+, , troca de seção e fecha com Esc", { timeout: 60_000 }, async () => {
    const { page } = running;
    await page.click("[data-testid=open-settings]");
    await page.waitForSelector("#settings-modal:not([hidden])");
    expect(await page.locator(".settings-tab").allTextContents()).toEqual(["Aparência", "Tela", "Terminal", "Notificações", "Uso dos agentes", "Skills", "Idioma", "Dados", "Atalhos"]);
    await page.click('.settings-tab[data-settings-tab="terminal"]');
    expect(await page.locator('.settings-pane[data-settings-pane="terminal"]').isVisible()).toBe(true);
    expect(await page.locator('.settings-pane[data-settings-pane="look"]').isHidden()).toBe(true);
    await page.keyboard.press("Escape");
    expect(await page.locator("#settings-modal").isHidden()).toBe(true);
    await page.keyboard.press("Control+,");
    await page.waitForSelector("#settings-modal:not([hidden])");
    await page.click("#settings-close");
    expect(await page.locator("#settings-modal").isHidden()).toBe(true);
  });

  it("tamanho da fonte muda os terminais abertos na hora, fica salvo, rejeita valor inválido e restaura o padrão", { timeout: 90_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Config");
    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    await page.click("#terminal-modal-submit");
    await page.waitForSelector(".xterm-rows", { timeout: 15_000 });
    const fontSize = () => page.locator(".xterm-rows").first().evaluate((el) => getComputedStyle(el).fontSize);
    expect(await fontSize()).toBe("13px");

    await page.click("[data-testid=open-settings]");
    await page.click('.settings-tab[data-settings-tab="terminal"]');
    await page.fill("#set-term-font", "18");
    await page.locator("#set-term-font").dispatchEvent("change");
    await waitUntil(async () => (await fontSize()) === "18px", 10_000, "fonte 18px");
    expect(JSON.parse(await page.evaluate(() => localStorage.getItem("calixto_settings")!)).terminalFontSize).toBe(18);

    // valor fora de 10–24 é recusado e o campo volta ao valor anterior
    await page.fill("#set-term-font", "99");
    await page.locator("#set-term-font").dispatchEvent("change");
    expect(await page.inputValue("#set-term-font")).toBe("18");
    expect(await fontSize()).toBe("18px");

    // Redefinir é em dois cliques: o primeiro só arma o botão e NÃO muda nada
    await page.click("#settings-reset");
    expect(await page.locator("#settings-reset").getAttribute("data-armed")).toBe("true");
    expect(await page.locator("#settings-reset-label").textContent()).toBe("Clique de novo para confirmar");
    expect(await fontSize()).toBe("18px");
    await page.click("#settings-reset");
    expect(await page.locator("#settings-reset").getAttribute("data-armed")).toBe("false");
    await waitUntil(async () => (await fontSize()) === "13px", 10_000, "fonte volta a 13px");
    expect(await page.inputValue("#set-term-font")).toBe("13");
  });

  it("shell padrão vem marcado no modal Novo Terminal", { timeout: 60_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Shell");
    await page.click("[data-testid=open-settings]");
    await page.click('.settings-tab[data-settings-tab="terminal"]');
    await page.selectOption("#set-default-shell", "cmd");
    await page.click("#settings-close");
    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    expect(await page.inputValue("#terminal-shell-select")).toBe("cmd");
  });

  it("com a física dos fios desligada o fio fica parado ao mover um nó", { timeout: 90_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Fios");
    for (const name of ["Um", "Dois"]) {
      await page.click("#toolbar-add-terminal");
      await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
      await page.fill("#terminal-name-input", name);
      await page.click("#terminal-modal-submit");
      await waitUntil(async () => (await page.locator(`.canvas-card:has(.node-title:text-is("${name}"))`).count()) === 1, 15_000, `card ${name}`);
    }
    const wsId = await page.evaluate(() => (window as any).__currentWorkspaceId as string);
    const nodes = (await invoke(page, "node.list", { workspaceId: wsId })) as Array<{ id: string; x: number; y: number; payload: any }>;
    const um = nodes.find((n) => n.payload?.name === "Um")!;
    const dois = nodes.find((n) => n.payload?.name === "Dois")!;
    await invoke(page, "connection.create", { workspaceId: wsId, from: um.id, to: dois.id, kind: "comm" });

    await page.click("[data-testid=open-settings]");
    await page.click('.settings-tab[data-settings-tab="canvas"]');
    await page.uncheck("#set-rope");
    await page.click("#settings-close");

    await page.evaluate(() => (window as any).__reloadCanvas());
    await page.waitForSelector("#connections-svg path.connection-wire", { state: "attached" });
    await invoke(page, "node.update", { workspaceId: wsId, nodeId: dois.id, patch: { x: dois.x + 500, y: dois.y - 300 } });
    await page.evaluate(() => (window as any).__reloadCanvas());
    const d = () => page.locator("#connections-svg path.connection-wire").first().getAttribute("d");
    const first = await d();
    await page.waitForTimeout(300);
    expect(await d()).toBe(first); // parado: sem simulação
  });

  const openSettingsTab = async (page: Running["page"], tab: string) => {
    if (await page.locator("#settings-modal").isHidden()) await page.click("[data-testid=open-settings]");
    await page.click(`.settings-tab[data-settings-tab="${tab}"]`);
  };
  const addTerminal = async (page: Running["page"], name: string) => {
    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    await page.fill("#terminal-name-input", name);
    await page.click("#terminal-modal-submit");
    await page.waitForSelector(`.canvas-card:has(.node-title:text-is("${name}")) .xterm-rows span`, { timeout: 15_000 });
  };

  it("Tela: fundo do canvas, estilo de seleção e cursor de mão mudam a aparência de verdade", { timeout: 90_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Tela");
    await addTerminal(page, "T1");
    await page.click('.canvas-card:has(.node-title:text-is("T1")) .node-title');
    await page.waitForSelector(".canvas-card.selected");
    const bg = () => page.locator("#viewport").evaluate((el) => getComputedStyle(el).backgroundImage);
    const outline = () => page.locator(".canvas-card.selected").evaluate((el) => getComputedStyle(el).outlineStyle);

    expect(await bg()).toContain("linear-gradient");
    expect(await outline()).toBe("dashed");
    await openSettingsTab(page, "canvas");
    await page.selectOption("#set-canvas-bg", "dots");
    expect(await bg()).toContain("radial-gradient");
    await page.selectOption("#set-canvas-bg", "plain");
    expect(await bg()).toBe("none");
    await page.selectOption("#set-selection", "solid");
    expect(await outline()).toBe("solid");

    await openSettingsTab(page, "look");
    const cursor = () => page.locator("#btn-settings").evaluate((el) => getComputedStyle(el).cursor);
    expect(await cursor()).toBe("pointer");
    await page.uncheck("#set-hand");
    expect(await cursor()).toBe("default");
  });

  it("Tela: focar ao passar o cursor dá o teclado ao terminal sob o ponteiro", { timeout: 90_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Foco");
    await addTerminal(page, "F1");
    const inXterm = () => page.evaluate(() => !!document.activeElement?.closest(".xterm"));
    const card = page.locator('.canvas-card:has(.node-title:text-is("F1"))');
    await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
    await page.mouse.move(5, 5);
    await card.hover();
    expect(await inXterm()).toBe(false); // desligado: só passar o mouse não foca

    await openSettingsTab(page, "canvas");
    await page.check("#set-focus-hover");
    await page.click("#settings-close");
    await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
    await page.mouse.move(5, 5);
    await card.hover();
    await waitUntil(inXterm, 5000, "terminal focado ao passar o mouse");
  });

  it("Tela: confirmar antes de excluir pergunta antes de apagar o nó com Delete", { timeout: 90_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Excluir");
    await addTerminal(page, "X1");
    await openSettingsTab(page, "canvas");
    await page.check("#set-confirm-delete");
    await page.click("#settings-close");

    const nodeCount = () => page.locator(".canvas-card").count();
    await page.click('.canvas-card:has(.node-title:text-is("X1")) .node-title');
    await page.keyboard.press("Delete");
    await page.waitForSelector("#confirm-modal:not([hidden])");
    await page.click("#confirm-modal-cancel");
    expect(await nodeCount()).toBe(1);

    await page.keyboard.press("Delete");
    await page.waitForSelector("#confirm-modal:not([hidden])");
    await page.click("#confirm-modal-confirm");
    await waitUntil(async () => (await nodeCount()) === 0, 10_000, "nó excluído após confirmar");
  });

  it("Terminal: família, espaçamento vertical e tema padrão dos terminais novos", { timeout: 90_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Visual");
    await addTerminal(page, "V1");
    const family = () => page.locator(".xterm-rows").first().evaluate((el) => getComputedStyle(el).fontFamily);
    const rowHeight = () => page.locator(".xterm-rows > div").first().evaluate((el) => el.getBoundingClientRect().height);
    const before = await rowHeight();
    expect(await family()).toContain("Cascadia");

    await openSettingsTab(page, "terminal");
    await page.selectOption("#set-term-family", "lucida");
    await waitUntil(async () => (await family()).includes("Lucida Console"), 10_000, "família Lucida");
    await page.selectOption("#set-term-line", "1.6");
    await waitUntil(async () => (await rowHeight()) > before, 10_000, "linhas mais altas");
    await page.selectOption("#set-term-theme", "light");
    await page.click("#settings-close");

    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    await page.click('.nt-tab[data-nt-tab="look"]');
    expect(await page.locator(".theme-card.active").getAttribute("data-theme")).toBe("light");
  });

  it("Dados: mostra o tamanho aproximado de cada projeto vindo do daemon", { timeout: 60_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Projeto Pesado");
    await addTerminal(page, "D1");
    await openSettingsTab(page, "data");
    await page.waitForSelector(".settings-usage-row");
    const row = page.locator(".settings-usage-row", { hasText: "Projeto Pesado" });
    expect(await row.count()).toBe(1);
    expect(await row.textContent()).toMatch(/1 nós · 0 conexões · \d+ eventos/);
    expect(await row.locator(".settings-usage-size").textContent()).toMatch(/\d.*(B|kB|MB)$/);
    expect(await page.locator("#settings-usage-total").textContent()).toMatch(/(B|kB|MB)$/);
  });
});
