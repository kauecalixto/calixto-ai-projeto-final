import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Page } from "playwright-core";
import { createWorkspace, invoke, launch, makeUserData, removeDir, type Running } from "./helpers.js";
import { ECHO_LOOP, WIN } from "./shell-cmds.ts";

/**
 * Animação da comunicação entre agentes, no app real. Os pedidos são `agent.ask` DE VERDADE (daemon, terminais e agentes
 * de eco reais); a tela só reage ao evento `agent.comm` que o orquestrador emite. Capturas com CALIXTO_DEMO_SHOTS=<pasta>.
 */
type Snap = Array<{ id: string; shown: string; want: string; from: string | null; to: string; wire: string | null; dots: number }>;
const snap = (page: Page): Promise<Snap> => page.evaluate(() => (window as unknown as { __commFx: { snapshot(): Snap } }).__commFx.snapshot());
const until = async (page: Page, fn: () => Promise<boolean>, ms: number, label: string) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await page.waitForTimeout(40);
  }
  throw new Error(`timeout: ${label} (${JSON.stringify(await snap(page))})`);
};

describe("Animação da comunicação entre agentes", () => {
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

  /** Equipe real: Lider, W1 e W2 com terminal de eco (e Fantasma, agente SEM terminal); Lider conectado a todos. */
  async function team() {
    const { page } = running;
    await createWorkspace(page, "Equipe");
    const wsId = await page.evaluate(() => (window as unknown as { __currentWorkspaceId: string }).__currentWorkspaceId);
    const req = async (method: string, params: Record<string, unknown>) => {
      const r = await invoke(page, method, { workspaceId: wsId, ...params });
      if (!r.ok) throw new Error(`${method}: ${JSON.stringify(r.error)}`);
      return r.result as any;
    };
    const mk = async (name: string, x: number, y: number, withTerminal: boolean) => {
      const t = withTerminal ? await req("terminal.create", { shell: WIN ? "powershell" : "bash", command: `Write-Host ('PRON'+'TO>${name}'); ${ECHO_LOOP}` }) : null;
      const node = await req("node.add", { kind: "agent", x, y, w: 300, h: 190, payload: { name, ...(t ? { terminalId: t.id } : {}) } });
      await req("agent.create", { nodeId: node.id, name });
      return { node, term: t };
    };
    const lider = await mk("Lider", 40, 140, true);
    const w1 = await mk("W1", 560, 20, true);
    const w2 = await mk("W2", 560, 300, true);
    const ghost = await mk("Fantasma", 560, 580, false);
    const wire: Record<string, string> = {};
    for (const [k, t] of [["w1", w1], ["w2", w2], ["ghost", ghost]] as const) {
      wire[k] = (await req("connection.create", { from: lider.node.id, to: t.node.id, kind: "comm", directed: true })).id;
    }
    await page.reload();
    await page.waitForSelector("body[data-ready=true]", { state: "attached", timeout: 60_000 });
    await page.waitForSelector('.canvas-card[data-kind="agent"]:has(.node-title:text-is("W2"))', { timeout: 30_000 });
    // os agentes de eco precisam estar lendo antes de receber pedidos
    for (const name of ["Lider", "W1", "W2"]) {
      await page.waitForFunction((n) => (document.body.textContent ?? "").replace(/\s+/g, "").includes(`PRONTO>${n}`), name, { timeout: 90_000 });
    }
    const ask = (target: string, prompt: string) => invoke(page, "agent.ask", { workspaceId: wsId, target, fromNodeId: lider.node.id, prompt, timeoutMs: 25_000 });
    return { page, wsId, lider, w1, w2, ghost, wire, ask };
  }

  const shot = async (page: Page, name: string) => {
    const dir = process.env["CALIXTO_DEMO_SHOTS"] ?? "";
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    await page.screenshot({ path: join(dir, `comunicacao-${name}.png`) });
  };

  it("pedido real: o fio e os cartões mostram comunicando, depois a resposta volta e tudo se desfaz", { timeout: 240_000 }, async () => {
    const t = await team();
    const { page } = t;
    // sem evento não há animação: nada na tela antes de qualquer pedido
    expect(await snap(page)).toEqual([]);
    expect(await page.locator(".canvas-card[data-comm], .comm-badge, #comm-fx-svg circle").count()).toBe(0);

    const pending = t.ask("W1", "ola W1");
    await until(page, async () => (await snap(page)).some((c) => c.shown === "sending"), 15_000, "fase sending");
    const during = (await snap(page))[0]!;
    expect(during.from).toBe(t.lider.node.id);
    expect(during.to).toBe(t.w1.node.id);
    expect(during.wire).toBe(t.wire.w1); // o fio REAL entre os dois
    await until(page, async () => (await page.locator("#comm-fx-svg circle").count()) === 3, 3000, "3 partículas");
    // a mensagem é a estrela da marca (uma por conversa), puxando o rastro de luz
    expect(await page.locator("#comm-fx-svg .comm-spark").count()).toBe(1);
    // as partículas estão em cima do fio (a menos de 4 px de algum ponto dele)
    const onWire = await page.evaluate((connId) => {
      const wire = document.querySelector(`.connection-line[data-conn-id="${connId}"]`) as SVGPathElement;
      const len = wire.getTotalLength();
      const pts = Array.from({ length: 240 }, (_, i) => wire.getPointAtLength((len * i) / 239));
      return Array.from(document.querySelectorAll("#comm-fx-svg circle"))
        .filter((c) => c.getAttribute("opacity") !== "0")
        .map((c) => {
          const x = Number(c.getAttribute("cx")), y = Number(c.getAttribute("cy"));
          return Math.min(...pts.map((p) => Math.hypot(p.x - x, p.y - y)));
        });
    }, t.wire.w1);
    expect(onWire.length).toBeGreaterThan(0);
    expect(Math.max(...onWire)).toBeLessThan(4);
    expect(await page.locator(`.connection-line[data-conn-id="${t.wire.w1}"]`).evaluate((e) => e.classList.contains("comm-sending"))).toBe(true);
    // só os dois envolvidos acendem; W2 e Fantasma não
    expect(await page.locator(".canvas-card[data-comm]").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.nodeId).sort())).toEqual([t.lider.node.id, t.w1.node.id].sort());
    expect((await page.locator(".comm-badge").first().textContent())?.trim()).toBe("comunicando");
    await shot(page, "1-comunicando");
    // mais quadros do envio (a estrela e o rastro percorrem o fio)
    for (const n of ["a", "b", "c"]) {
      await page.waitForTimeout(110);
      await shot(page, `1${n}-comunicando`);
    }

    expect(((await pending) as any).ok).toBe(true);
    await until(page, async () => (await snap(page)).some((c) => c.shown === "done"), 10_000, "fase done");
    expect(await page.locator(`.connection-line[data-conn-id="${t.wire.w1}"]`).evaluate((e) => e.classList.contains("comm-done"))).toBe(true);
    await shot(page, "2-concluido");
    // acabou: nada fica aceso, sem etiqueta nem partícula (e o laço de quadros para)
    await until(page, async () => (await snap(page)).length === 0, 8000, "fim da animação");
    expect(await page.locator(".canvas-card[data-comm], .comm-badge, #comm-fx-svg circle").count()).toBe(0);
    expect(await page.locator(".connection-line[class*='comm-']").count()).toBe(0);
  });

  it("duas conversas ao mesmo tempo: cada fio com o seu estado, sem se misturar", { timeout: 240_000 }, async () => {
    const t = await team();
    const { page } = t;
    const a = t.ask("W1", "um");
    const b = t.ask("W2", "dois");
    await until(page, async () => (await snap(page)).length === 2 && (await snap(page)).every((c) => c.shown === "sending"), 15_000, "duas conversas");
    const s = await snap(page);
    expect(new Set(s.map((c) => c.wire))).toEqual(new Set([t.wire.w1, t.wire.w2]));
    expect(await page.locator("#comm-fx-svg circle").count()).toBe(6); // 3 por conversa
    expect(await page.locator(".canvas-card[data-comm]").count()).toBe(3); // Lider, W1, W2
    await shot(page, "3-duas-conversas");
    await Promise.all([a, b]);
    await until(page, async () => (await snap(page)).length === 0, 10_000, "fim");
  });

  it("falha real (agente sem terminal): vermelho na hora, sem partículas, e some sozinho", { timeout: 120_000 }, async () => {
    const t = await team();
    const { page } = t;
    const r = (await t.ask("Fantasma", "alguem ai?")) as any;
    expect(r.result.status).toBe("failed");
    await until(page, async () => (await snap(page)).some((c) => c.shown === "failed"), 5000, "falha");
    expect(await page.locator(`.connection-line[data-conn-id="${t.wire.ghost}"]`).evaluate((e) => e.classList.contains("comm-failed"))).toBe(true);
    expect(await page.locator("#comm-fx-svg circle").count()).toBe(0);
    expect((await page.locator(".comm-badge").first().textContent())?.trim()).toBe("falhou");
    await shot(page, "4-falha");
    await until(page, async () => (await snap(page)).length === 0, 8000, "falha some");
  });

  it("movimento reduzido: cor e etiqueta, nenhuma partícula, nenhum pulso", { timeout: 240_000 }, async () => {
    const t = await team();
    const { page } = t;
    await page.emulateMedia({ reducedMotion: "reduce" });
    const pending = t.ask("W1", "ola");
    await until(page, async () => (await snap(page)).length > 0, 15_000, "conversa");
    for (let i = 0; i < 10; i++) {
      expect(await page.locator("#comm-fx-svg circle").count()).toBe(0);
      await page.waitForTimeout(80);
    }
    expect(await page.locator(".comm-badge").count()).toBeGreaterThan(0);
    expect(await page.locator(".canvas-card[data-comm]").first().evaluate((e) => getComputedStyle(e).animationName)).toBe("none");
    await shot(page, "5-movimento-reduzido");
    await pending;
    await until(page, async () => (await snap(page)).length === 0, 10_000, "fim");
  });
});
