import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWorkspace, invoke as rawInvoke, launch, makeUserData, removeDir, waitUntil, type Running } from "./helpers.js";

async function invoke(page: Parameters<typeof rawInvoke>[0], method: string, params: unknown = {}): Promise<any> {
  const reply = await rawInvoke(page, method, params);
  if (!reply.ok) throw new Error(`${method}: ${reply.error.code} ${reply.error.message}`);
  return reply.result;
}

describe("Fios entre nós", () => {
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

  it("corda de 21 pontos entre os centros, por baixo dos nós, com hover e menu de apagar no botão direito", { timeout: 60_000 }, async () => {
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
    const nodes = (await invoke(page, "node.list", { workspaceId: wsId })) as Array<{ id: string; x: number; y: number; w: number; h: number; payload: any }>;
    const um = nodes.find((n) => n.payload?.name === "Um")!;
    const dois = nodes.find((n) => n.payload?.name === "Dois")!;
    const conn = await invoke(page, "connection.create", { workspaceId: wsId, from: um.id, to: dois.id, kind: "comm" });
    await page.evaluate(() => (window as any).__reloadCanvas());
    await page.waitForSelector("#connections-svg path.connection-wire", { state: "attached" });

    // O <svg> dos fios precisa ter tamanho > 0: o navegador NÃO renderiza SVG 0x0 (os fios nunca apareciam no app)
    const svgBox = await page.locator("#connections-svg").boundingBox();
    expect(svgBox!.width).toBeGreaterThan(0);
    expect(svgBox!.height).toBeGreaterThan(0);
    // o traço mantém a espessura na tela mesmo com zoom (non-scaling-stroke)
    expect(await page.locator("#connections-svg path.connection-wire").first().evaluate((el) => getComputedStyle(el).vectorEffect)).toBe("non-scaling-stroke");

    // 21 pontos => 20 segmentos Bézier; começa e termina nos CENTROS dos nós
    const d = (await page.locator("#connections-svg path.connection-wire").first().getAttribute("d"))!;
    expect(d.match(/ C /g)?.length).toBe(20);
    const [mx, my] = d.slice(2).split(" C ")[0]!.split(" ").map(Number);
    expect(Math.abs(mx! - (um.x + um.w / 2))).toBeLessThan(1);
    expect(Math.abs(my! - (um.y + um.h / 2))).toBeLessThan(1);
    const last = d.trim().split(", ").pop()!.split(" ").map(Number);
    expect(Math.abs(last[0]! - (dois.x + dois.w / 2))).toBeLessThan(1);
    expect(Math.abs(last[1]! - (dois.y + dois.h / 2))).toBeLessThan(1);

    // a camada de fios fica ABAIXO da dos nós (o fio só aparece no vão)
    const order = await page.evaluate(() => {
      const wires = getComputedStyle(document.querySelector("#connections-svg")!).zIndex;
      const nodesLayer = getComputedStyle(document.querySelector("#nodes-container")!).zIndex;
      return { wires: Number(wires), nodes: Number(nodesLayer) };
    });
    expect(order.wires).toBeLessThan(order.nodes);

    // estilo ocioso: cinza translúcido, fino, tracejado 6/4
    const style = await page.locator("#connections-svg path.connection-wire").first().evaluate((el) => {
      const s = getComputedStyle(el);
      return { width: s.strokeWidth, dash: s.strokeDasharray, cap: s.strokeLinecap };
    });
    expect(parseFloat(style.width)).toBeCloseTo(1.5, 1);
    expect(style.dash.replace(/px/g, "").replace(/,\s*/g, " ")).toBe("6 4");
    expect(style.cap).toBe("round");

    // hover (na área de clique larga) acende o fio em azul e mais grosso
    const hit = page.locator("#connections-svg path.connection-hit").first();
    await hit.dispatchEvent("mouseenter");
    const hovered = await page.locator("#connections-svg path.connection-wire").first().evaluate((el) => ({ cls: el.classList.contains("hover"), width: getComputedStyle(el).strokeWidth }));
    expect(hovered.cls).toBe(true);
    expect(parseFloat(hovered.width)).toBeCloseTo(2.5, 1);

    // botão direito no fio abre "Apagar conexão" e remove de verdade
    await hit.evaluate((el) => el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 400, clientY: 300 })));
    // a pílula mostra os dois nós ligados () e a tesoura apaga
    expect(await page.locator("#wire-menu .wire-chip").allTextContents()).toEqual(expect.arrayContaining([expect.stringContaining("Um"), expect.stringContaining("Dois")]));
    expect(await page.locator("#wire-menu .wire-chip").count()).toBe(2);
    await page.click("#wire-menu .wire-menu-item");
    await waitUntil(async () => ((await invoke(page, "connection.list", { workspaceId: wsId })) as any[]).every((c) => c.id !== conn.id), 10_000, "conexão apagada");
    expect(await page.locator("#connections-svg path.connection-wire").count()).toBe(0);
  });

  it("o fio balança quando um nó se move (inércia) e assenta com as pontas nos centros", { timeout: 60_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Corda");
    for (const name of ["Um", "Dois"]) {
      await page.click("#toolbar-add-terminal");
      await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
      await page.fill("#terminal-name-input", name);
      await page.click("#terminal-modal-submit");
      await waitUntil(async () => (await page.locator(`.canvas-card:has(.node-title:text-is("${name}"))`).count()) === 1, 15_000, `card ${name}`);
    }
    const wsId = await page.evaluate(() => (window as any).__currentWorkspaceId as string);
    const nodes = (await invoke(page, "node.list", { workspaceId: wsId })) as Array<{ id: string; x: number; y: number; w: number; h: number; payload: any }>;
    const um = nodes.find((n) => n.payload?.name === "Um")!;
    const dois = nodes.find((n) => n.payload?.name === "Dois")!;
    await invoke(page, "connection.create", { workspaceId: wsId, from: um.id, to: dois.id, kind: "comm" });
    await page.evaluate(() => (window as any).__reloadCanvas());
    await page.waitForSelector("#connections-svg path.connection-wire", { state: "attached" });

    // O ponto do meio da corda (11º de 21): em repouso o valor para de mudar.
    const mid = () =>
      page.locator("#connections-svg path.connection-wire").first().evaluate((el) => {
        const segs = el.getAttribute("d")!.split(" C ");
        return segs[10]!.split(", ").pop()!.split(" ").map(Number) as [number, number];
      });
    const settled = async () => {
      let prev = await mid();
      for (let i = 0; i < 100; i++) {
        await page.waitForTimeout(150);
        const cur = await mid();
        if (Math.hypot(cur[0] - prev[0], cur[1] - prev[1]) < 0.05) return cur;
        prev = cur;
      }
      throw new Error("a corda nunca assentou");
    };
    const rest = await settled();

    // Move o nó "Dois" para cima e longe: a corda precisa se mexer por um tempo depois do movimento.
    await invoke(page, "node.update", { workspaceId: wsId, nodeId: dois.id, patch: { x: dois.x + 500, y: dois.y - 300 } });
    await page.evaluate(() => (window as any).__reloadCanvas());
    // Balanço: com inércia a corda passa do ponto e volta, então o caminho percorrido pelo meio é bem maior que o
    // deslocamento líquido (sem inércia ela só desliza para o destino).
    const samples: Array<[number, number]> = [await mid()];
    for (let i = 0; i < 150; i++) {
      await page.waitForTimeout(30);
      const cur = await mid();
      const prev = samples[samples.length - 1]!;
      samples.push(cur);
      if (i > 10 && Math.hypot(cur[0] - prev[0], cur[1] - prev[1]) < 0.05) break;
    }
    const pathLen = samples.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - samples[i]![0], p[1] - samples[i]![1]), 0);
    const net = Math.hypot(samples.at(-1)![0] - samples[0]![0], samples.at(-1)![1] - samples[0]![1]);
    expect(pathLen).toBeGreaterThan(net * 3);

    // Assenta: ponta final no centro do nó movido, e o meio saiu de onde estava.
    const end = await settled();
    expect(Math.hypot(end[0] - rest[0], end[1] - rest[1])).toBeGreaterThan(50);
    const d = (await page.locator("#connections-svg path.connection-wire").first().getAttribute("d"))!;
    const last = d.trim().split(", ").pop()!.split(" ").map(Number);
    expect(Math.abs(last[0]! - (dois.x + 500 + dois.w / 2))).toBeLessThan(1);
    expect(Math.abs(last[1]! - (dois.y - 300 + dois.h / 2))).toBeLessThan(1);
  });
});
