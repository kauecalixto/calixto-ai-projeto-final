import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { daemonPid, isAlive, launch, makeUserData, removeDir, waitUntil, type Running } from "./helpers.js";

/**
 * Animação de encerramento no app real. Prova: (1) a despedida aparece quando o app é fechado, (2) o app termina por inteiro
 * (processo principal e daemon) em poucos segundos, (3) a despedida NÃO substitui a parada do daemon, (4) fechar pelo X da
 * janela passa pelo mesmo caminho, (5) movimento reduzido encurta e remove o movimento. Capturas: CALIXTO_DEMO_SHOTS=<pasta>.
 */
let running: Running | null = null;
afterEach(async () => {
  const r = running;
  running = null;
  if (r) {
    try {
      await r.app.close();
    } catch {
      // já fechado pelo teste
    }
    removeDir(r.userData);
  }
});

const shotDir = process.env["CALIXTO_DEMO_SHOTS"] ?? "";
const shot = async (r: Running, name: string) => {
  if (!shotDir) return;
  mkdirSync(shotDir, { recursive: true });
  await r.page.screenshot({ path: join(shotDir, `despedida-${name}.png`) }).catch(() => undefined);
};

describe("Animação de encerramento", () => {
  it("sem CALIXTO_FAREWELL (testes) o app fecha direto, sem despedida: nada atrasa a suíte", { timeout: 60_000 }, async () => {
    running = await launch(makeUserData());
    const pid = await daemonPid(running.app);
    const t0 = Date.now();
    const closed = running.app.evaluate(({ app }) => app.quit());
    await Promise.race([closed, new Promise((r) => setTimeout(r, 200))]).catch(() => undefined);
    expect(await running.page.locator("#farewell").count().catch(() => 0)).toBe(0);
    await waitUntil(() => !isAlive(pid), 15_000, "daemon parou");
    expect(Date.now() - t0).toBeLessThan(15_000);
  });

  it("com a animação: a despedida aparece, o app só sai depois dela e o daemon é parado", { timeout: 60_000 }, async () => {
    running = await launch(makeUserData(), { CALIXTO_FAREWELL: "1" });
    const { page } = running;
    const pid = await daemonPid(running.app);
    const appPid = running.app.process().pid!;
    expect(await page.locator("#farewell").count()).toBe(0); // nada na tela antes de fechar
    const t0 = Date.now();
    void running.app.evaluate(({ app }) => app.quit()).catch(() => undefined);
    await page.waitForSelector("#farewell.play", { timeout: 5000 });
    const t1 = Date.now() - t0;
    expect((await page.locator(".farewell-title").textContent())?.trim()).toBe("Até a próxima");
    expect((await page.locator(".farewell-sub").textContent())?.trim()).toBe("Encerrando seus agentes com segurança…");
    // movimento presente: pontos de luz e anéis
    expect(await page.locator(".farewell-orb").count()).toBeGreaterThan(3);
    expect(await page.locator(".farewell-ring").count()).toBe(2);
    // o processo principal NÃO sai antes do fim da animação (~1,9 s); o daemon já parou em paralelo (a despedida não o atrasa)
    expect(isAlive(appPid), "app ainda aberto no meio da despedida").toBe(true);
    // sequência de quadros da cena
    // (a janela fecha ao fim da cena: depois disso não há mais o que capturar)
    if (shotDir) {
      for (const [i, ms] of [[1, 100], [2, 220], [3, 220], [4, 220], [5, 220], [6, 200]] as const) {
        try {
          await page.waitForTimeout(ms);
        } catch {
          break;
        }
        await shot(running, `quadro-${i}`);
      }
    }
    // ...e sai logo depois, por inteiro
    await waitUntil(() => !isAlive(pid), 15_000, "daemon parou");
    await waitUntil(() => !isAlive(appPid), 15_000, "app encerrou");
    const total = Date.now() - t0;
    expect(total).toBeGreaterThan(1500); // a despedida teve o tempo dela
    expect(total).toBeLessThan(9000); // e não prendeu o encerramento
    process.stdout.write(`[despedida] aparece em ${t1} ms; app encerrado por inteiro em ${total} ms\n`);
  });

  it("movimento reduzido: sem pontos nem anéis e bem mais curto", { timeout: 60_000 }, async () => {
    running = await launch(makeUserData(), { CALIXTO_FAREWELL: "1" });
    const { page } = running;
    await page.emulateMedia({ reducedMotion: "reduce" });
    const pid = await daemonPid(running.app);
    const t0 = Date.now();
    void running.app.evaluate(({ app }) => app.quit()).catch(() => undefined);
    await page.waitForSelector("#farewell", { timeout: 5000 });
    expect(await page.locator("#farewell").getAttribute("data-reduced")).toBe("true");
    expect(await page.locator(".farewell-orb, .farewell-ring").count()).toBe(0);
    expect(await page.locator(".farewell-title").evaluate((e) => getComputedStyle(e).animationName)).toBe("none");
    await shot(running, "2-movimento-reduzido");
    await waitUntil(() => !isAlive(pid), 15_000, "daemon parou");
    expect(Date.now() - t0).toBeLessThan(6000);
  });

  it("fechar pelo X da janela passa pelo mesmo caminho: despedida e encerramento por inteiro", { timeout: 60_000 }, async () => {
    running = await launch(makeUserData(), { CALIXTO_FAREWELL: "1" });
    const { page } = running;
    const pid = await daemonPid(running.app);
    void running.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close()).catch(() => undefined);
    await page.waitForSelector("#farewell.play", { timeout: 5000 });
    await waitUntil(() => !isAlive(pid), 15_000, "daemon parou");
  });
});
