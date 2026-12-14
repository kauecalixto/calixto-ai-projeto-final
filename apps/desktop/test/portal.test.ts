import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWorkspace, invoke as rawInvoke, launch, makeUserData, removeDir, waitUntil, type Running } from "./helpers.js";

async function invoke(page: Parameters<typeof rawInvoke>[0], method: string, params: unknown = {}): Promise<any> {
  const reply = await rawInvoke(page, method, params);
  if (!reply.ok) throw new Error(`${method}: ${reply.error.code} ${reply.error.message}`);
  return reply.result;
}

const PAGE_A = `<!doctype html><html lang="pt"><head><meta charset="utf-8"><title>Página de Teste A</title></head><body>
<h1>Olá portal</h1><a href="/b" id="to-b">Ir para B</a>
<label>Nome <input id="name" aria-label="Seu nome"></label>
<button id="btn" onclick="document.getElementById('out').textContent='Olá, '+document.getElementById('name').value">Cumprimentar</button>
<p id="out"></p></body></html>`;
const PAGE_B = `<!doctype html><html><head><meta charset="utf-8"><title>Página de Teste B</title></head><body><h1>Página B</h1></body></html>`;

describe("Portal: navegador de verdade dentro do card", () => {
  let running: Running;
  let server: Server;
  let origin: string;
  const hits: string[] = [];

  beforeEach(async () => {
    hits.length = 0;
    server = createServer((req, res) => {
      hits.push(req.url ?? "");
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(req.url === "/b" ? PAGE_B : PAGE_A);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    running = await launch(makeUserData());
  });

  afterEach(async () => {
    try {
      await running.app.close();
    } finally {
      removeDir(running.userData);
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  /** Páginas web abertas pelos portais (processo principal): url, título, e se a página enxerga ponte/Node. */
  const webPages = () =>
    running.app.evaluate(async ({ webContents }, base) => {
      const out: Array<{ url: string; title: string; leaks: string }> = [];
      for (const wc of webContents.getAllWebContents()) {
        if (!wc.getURL().startsWith(base)) continue;
        const leaks = await wc.executeJavaScript("[typeof window.calixto, typeof require, typeof process, typeof module].join(',')");
        out.push({ url: wc.getURL(), title: wc.getTitle(), leaks });
      }
      return out;
    }, origin);

  /** Estado dos navegadores nativos (um por portal): visível e retângulo em pixels da janela. */
  const nativeViews = () =>
    running.app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]!;
      return (win.contentView.children as unknown as Array<{ getVisible(): boolean; getBounds(): { x: number; y: number; width: number; height: number } }>).map((v) => ({ visible: v.getVisible(), bounds: v.getBounds() }));
    });

  const evalInPortal = (code: string) =>
    running.app.evaluate(({ webContents }, [base, js]) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().startsWith(base as string));
      return wc ? wc.executeJavaScript(js as string) : Promise.resolve(null);
    }, [origin, code] as const);

  it("abre páginas de verdade, volta/avança, recusa endereços perigosos, isola a página e some sob janelas", { timeout: 120_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Web");
    await page.click('[data-action="add-portal"]');
    const card = page.locator(".portal-card").first();
    await card.waitFor({ timeout: 15_000 });

    // nasce vazio, sem endereço nem dados inventados
    expect(await card.locator(".portal-url-input").inputValue()).toBe("");
    const initialText = (await card.textContent()) ?? "";
    expect(initialText).toContain("Digite um endereço");
    expect(initialText).not.toMatch(/github|Playwright|Portal #1|Sign in|Navbar/i);

    // "127.0.0.1:porta" sem esquema vira http:// e a página REAL é carregada
    await card.locator(".portal-url-input").fill(origin.replace("http://", ""));
    await card.locator(".portal-url-input").press("Enter");
    await waitUntil(async () => (await webPages()).some((p) => p.title === "Página de Teste A"), 20_000, "página A carregada");
    expect(hits).toContain("/");
    await waitUntil(async () => (await card.locator(".portal-url-input").inputValue()).startsWith(origin), 10_000, "endereço atualizado na barra");
    expect(await card.locator(".portal-viewport").getAttribute("title")).toBe("Página de Teste A");

    // a página não enxerga a ponte do app nem Node
    const [pageA] = (await webPages()).filter((p) => p.title === "Página de Teste A");
    expect(pageA!.leaks).toBe("undefined,undefined,undefined,undefined");

    // o navegador nativo está visível exatamente sobre o retângulo do card
    await waitUntil(async () => (await nativeViews()).some((v) => v.visible), 10_000, "navegador visível");
    const rect = await card.locator(".portal-viewport").boundingBox();
    const view = (await nativeViews()).find((v) => v.visible)!;
    expect(Math.abs(view.bounds.x - rect!.x)).toBeLessThanOrEqual(2);
    expect(Math.abs(view.bounds.y - rect!.y)).toBeLessThanOrEqual(2);
    expect(Math.abs(view.bounds.width - rect!.width)).toBeLessThanOrEqual(2);
    expect(Math.abs(view.bounds.height - rect!.height)).toBeLessThanOrEqual(2);

    // navegar para B, voltar e avançar
    await card.locator(".portal-url-input").fill(`${origin}/b`);
    await card.locator(".portal-url-input").press("Enter");
    await waitUntil(async () => (await webPages()).some((p) => p.title === "Página de Teste B"), 20_000, "página B");
    await waitUntil(async () => !(await card.locator(".portal-back").isDisabled()), 10_000, "voltar habilitado");
    await card.locator(".portal-back").click();
    await waitUntil(async () => (await webPages()).some((p) => p.url === `${origin}/`), 10_000, "voltou para A");
    await waitUntil(async () => !(await card.locator(".portal-forward").isDisabled()), 10_000, "avançar habilitado");

    // endereços perigosos são recusados e nada é carregado
    const hitsBefore = hits.length;
    for (const bad of ["javascript:alert(1)", "file:///C:/Windows/win.ini", "opencanvas://app/index.html", "data:text/html,<b>x</b>", "ftp://127.0.0.1/x"]) {
      await card.locator(".portal-url-input").fill(bad);
      await card.locator(".portal-url-input").press("Enter");
      await waitUntil(async () => ((await page.locator("#toast-container, .toast").allTextContents()).join(" ")).includes("Endereço inválido"), 5_000, `recusa de ${bad}`);
    }
    expect(hits.length).toBe(hitsBefore);
    expect((await webPages()).some((p) => p.url === `${origin}/`)).toBe(true);

    // a URL fica gravada no nó (sobrevive a reabrir)
    const wsId = await page.evaluate(() => (window as any).__currentWorkspaceId as string);
    await waitUntil(async () => (((await invoke(page, "node.list", { workspaceId: wsId })) as any[]).find((n) => n.payload?.type === "portal")?.payload?.url ?? "") === `${origin}/`, 10_000, "url persistida");

    // uma janela do app por cima (Configurações) esconde o navegador nativo; fechar traz de volta
    await page.click("[data-testid=open-settings]");
    await waitUntil(async () => !(await nativeViews()).some((v) => v.visible), 10_000, "escondido sob a janela");
    await page.click("#settings-close");
    await waitUntil(async () => (await nativeViews()).some((v) => v.visible), 10_000, "visível de novo");

    // apagar o nó fecha o navegador
    const portalNode = ((await invoke(page, "node.list", { workspaceId: wsId })) as any[]).find((n) => n.payload?.type === "portal");
    await invoke(page, "node.delete", { workspaceId: wsId, nodeId: portalNode.id });
    await page.evaluate(() => (window as any).__reloadCanvas());
    await waitUntil(async () => (await webPages()).length === 0, 15_000, "navegador fechado");
  });

  it("um agente (CLI) controla o mesmo navegador: árvore de acessibilidade real, preencher e clicar", { timeout: 120_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Agente Web");
    const wsId = await page.evaluate(() => (window as any).__currentWorkspaceId as string);
    await page.click('[data-action="add-portal"]');
    await page.locator(".portal-card").first().waitFor({ timeout: 15_000 });
    const node = ((await invoke(page, "node.list", { workspaceId: wsId })) as any[]).find((n) => n.payload?.type === "portal");

    // sem página aberta a árvore é um erro claro, não uma árvore inventada
    await expect(invoke(page, "portal.getAccessibilityTree", { workspaceId: wsId, nodeId: node.id })).rejects.toThrow(/ainda não abriu/);

    const nav = await invoke(page, "portal.navigate", { workspaceId: wsId, nodeId: node.id, url: origin });
    expect(nav).toMatchObject({ url: `${origin}/`, title: "Página de Teste A", status: 200 });

    const ax = await invoke(page, "portal.getAccessibilityTree", { workspaceId: wsId, nodeId: node.id });
    const text = JSON.stringify(ax.tree);
    expect(text).toContain("Olá portal"); // o título da página de teste, lido da página real
    expect(text).toContain("Cumprimentar");
    expect(text).toContain("Seu nome");
    expect(text).not.toMatch(/Header \/ Navbar|Calixto Portal Session|Navigation Target/); // nada do que era inventado

    const fill = await invoke(page, "portal.action", { workspaceId: wsId, nodeId: node.id, action: "fill", selector: "#name", value: "Maria" });
    expect(fill.success).toBe(true);
    await invoke(page, "portal.action", { workspaceId: wsId, nodeId: node.id, action: "click", selector: "#btn" });
    await waitUntil(async () => (await evalInPortal("document.getElementById('out').textContent")) === "Olá, Maria", 10_000, "clique de verdade");

    // elemento que não existe é erro, não "success: true"
    await expect(invoke(page, "portal.action", { workspaceId: wsId, nodeId: node.id, action: "click", selector: "#nao-existe" })).rejects.toThrow(/nenhum elemento/);
    // nó que não é portal é recusado antes de falar com o app
    await expect(invoke(page, "portal.getAccessibilityTree", { workspaceId: wsId, nodeId: "no-inexistente" })).rejects.toThrow();
  });

  it("dá para ampliar o portal: arrastar a alça do canto, botão de expandir e Esc, com o navegador acompanhando", { timeout: 120_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Ampliar");
    await page.click('[data-action="add-portal"]');
    const card = page.locator(".portal-card").first();
    await card.waitFor({ timeout: 15_000 });
    await card.locator(".portal-url-input").fill(origin.replace("http://", ""));
    await card.locator(".portal-url-input").press("Enter");
    await waitUntil(async () => (await webPages()).some((p) => p.title === "Página de Teste A"), 20_000, "página carregada");
    await waitUntil(async () => (await nativeViews()).some((v) => v.visible), 10_000, "navegador visível");

    const size = async () => (await card.boundingBox())!;
    const viewWidth = async () => (await nativeViews()).find((v) => v.visible)?.bounds.width ?? 0;
    const small = await size();

    // 1. a alça do canto NÃO fica sob o navegador: arrastar dela aumenta o card (e o navegador junto)
    const handle = card.locator(".node-resize-handle");
    const hb = (await handle.boundingBox())!;
    const hx = hb.x + hb.width / 2;
    const hy = hb.y + hb.height / 2;
    // O navegador é uma janela nativa SEMPRE por cima do HTML (e o mouse do Playwright passa por cima dela), então a
    // prova é geométrica: o retângulo do navegador não pode cruzar o da alça de redimensionar.
    const nv = (await nativeViews()).find((v) => v.visible)!.bounds;
    const overlaps = nv.x < hb.x + hb.width && nv.x + nv.width > hb.x && nv.y < hb.y + hb.height && nv.y + nv.height > hb.y;
    expect(overlaps).toBe(false);
    await page.mouse.move(hx, hy);
    await page.mouse.down();
    await page.mouse.move(hx + 120, hy + 90, { steps: 8 });
    await page.mouse.up();
    await waitUntil(async () => (await size()).width > small.width + 100 && (await size()).height > small.height + 70, 10_000, "card cresceu com a alça");
    await waitUntil(async () => (await viewWidth()) > small.width + 60, 10_000, "navegador acompanhou a alça");

    // 2. expandir: ocupa quase toda a área do canvas e o navegador cobre o retângulo da página
    const area = (await page.locator("#viewport").boundingBox())!;
    const before = await size();
    await card.locator(".portal-expand-btn").click();
    await waitUntil(async () => (await size()).width > area.width * 0.85, 10_000, "card expandido");
    expect((await size()).height).toBeGreaterThan(area.height * 0.7);
    await waitUntil(async () => (await viewWidth()) > area.width * 0.8, 10_000, "navegador expandido");
    const rect = (await card.locator(".portal-viewport").boundingBox())!;
    const view = (await nativeViews()).find((v) => v.visible)!;
    expect(Math.abs(view.bounds.width - rect.width)).toBeLessThanOrEqual(2);
    expect(Math.abs(view.bounds.height - rect.height)).toBeLessThanOrEqual(2);

    // 3. clicar de novo volta ao tamanho de antes; Esc também recolhe
    await card.locator(".portal-expand-btn").click();
    await waitUntil(async () => Math.abs((await size()).width - before.width) <= 2, 10_000, "voltou ao tamanho de antes");
    await card.locator(".portal-expand-btn").click();
    await waitUntil(async () => (await size()).width > area.width * 0.85, 10_000, "expandido de novo");
    await page.keyboard.press("Escape");
    await waitUntil(async () => Math.abs((await size()).width - before.width) <= 2, 10_000, "Esc recolheu");

    // 4. o tamanho fica gravado no nó
    const wsId = await page.evaluate(() => (window as any).__currentWorkspaceId as string);
    const node = ((await invoke(page, "node.list", { workspaceId: wsId })) as any[]).find((n) => n.payload?.type === "portal");
    await waitUntil(async () => Math.abs((((await invoke(page, "node.list", { workspaceId: wsId })) as any[]).find((n) => n.id === node.id)?.w ?? 0) - before.width) <= 2, 10_000, "largura gravada");
  });
});
