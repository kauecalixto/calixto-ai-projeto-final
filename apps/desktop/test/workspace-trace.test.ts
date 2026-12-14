import { readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "vitest";
import { createWorkspace, launch, makeUserData, removeDir, type Running } from "./helpers.js";

// Sonda de diagnóstico (só roda com OC_TRACE=1): onde o navegador gasta o tempo ao trocar de projeto.
describe.skipIf(!process.env["OC_TRACE"])("trace da troca de projeto", () => {
  let running: Running;
  beforeEach(async () => {
    running = await launch(makeUserData(), process.env["OC_GL"] ? { CALIXTO_TERMINAL_RENDERER: "gpu" } : {});
  });
  afterEach(async () => {
    try {
      await running.app.close();
    } finally {
      removeDir(running.userData);
    }
  });

  it("agrega o trace", { timeout: 300_000 }, async () => {
    const { page, app } = running;
    const PER_WS = 8;
    for (const name of ["Alfa", "Beta"]) {
      await createWorkspace(page, name);
      for (let i = 0; i < PER_WS; i++) {
        await page.click("#toolbar-add-terminal");
        await page.waitForSelector("#terminal-create-modal:not([hidden])");
        await page.fill("#terminal-init-cmd-input", i % 2 === 0 ? "while ($true) { 'saida ' + ('x' * 70); Start-Sleep -Milliseconds 100 }" : "1..400 | ForEach-Object { 'historico ' + $_ + ' ' + ('y' * 60) }");
        await page.click("#terminal-modal-submit");
        await page.waitForSelector("#terminal-create-modal", { state: "hidden" });
      }
      await page.waitForTimeout(2500);
    }
    const out = join(tmpdir(), `oc-trace-${Date.now()}.json`);
    await app.evaluate(async ({ contentTracing }) => {
      await contentTracing.startRecording({ included_categories: ["devtools.timeline", "disabled-by-default-devtools.timeline", "v8"], excluded_categories: [] });
    });
    await page.locator(".workspace-item", { hasText: "Alfa" }).first().click();
    await page.waitForFunction(() => document.querySelector("[data-testid=title]")?.textContent === "Alfa");
    await page.waitForTimeout(2500);
    await app.evaluate(async ({ contentTracing }, path) => {
      await contentTracing.stopRecording(path as string);
    }, out);

    const raw = JSON.parse(readFileSync(out, "utf8")) as { traceEvents: Array<{ name: string; ph: string; dur?: number; pid: number; tid: number; args?: any; ts: number }> } | Array<any>;
    const events = Array.isArray(raw) ? raw : raw.traceEvents;
    const mainThreads = new Set<string>();
    for (const e of events) if (e.name === "thread_name" && e.args?.name === "CrRendererMain") mainThreads.add(`${e.pid}:${e.tid}`);
    const sums = new Map<string, { ms: number; n: number }>();
    for (const e of events) {
      if (e.ph !== "X" || !e.dur || !mainThreads.has(`${e.pid}:${e.tid}`)) continue;
      const cur = sums.get(e.name) ?? { ms: 0, n: 0 };
      cur.ms += e.dur / 1000;
      cur.n++;
      sums.set(e.name, cur);
    }
    const top = [...sums.entries()].sort((a, b) => b[1].ms - a[1].ms).slice(0, 22).map(([k, v]) => `${Math.round(v.ms)}ms x${v.n} ${k}`);
    console.log(["TRACE", ...top].join(String.fromCharCode(10)));
    const t0 = Math.min(...events.filter((e) => mainThreads.has(`${e.pid}:${e.tid}`) && e.ph === "X").map((e) => e.ts));
    const layouts = events.filter((e) => e.name === "Layout" && e.ph === "X" && mainThreads.has(`${e.pid}:${e.tid}`)).sort((x, y) => (y.dur ?? 0) - (x.dur ?? 0)).slice(0, 8);
    console.log(["LAYOUTS", ...layouts.map((e) => `${Math.round((e.dur ?? 0) / 1000)}ms at +${Math.round((e.ts - t0) / 1000)}ms dirty=${e.args?.beginData?.dirtyObjects} total=${e.args?.beginData?.totalObjects}`)].join(String.fromCharCode(10)));
    const timers = events.filter((e) => e.name === "TimerFire" && e.ph === "X" && mainThreads.has(`${e.pid}:${e.tid}`)).sort((x, y) => (y.dur ?? 0) - (x.dur ?? 0)).slice(0, 5);
    console.log(["TIMERS", ...timers.map((e) => `${Math.round((e.dur ?? 0) / 1000)}ms at +${Math.round((e.ts - t0) / 1000)}ms`)].join(String.fromCharCode(10)));
    rmSync(out, { force: true });
  });
});
