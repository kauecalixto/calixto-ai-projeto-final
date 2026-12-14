import { afterEach, beforeEach } from "vitest";
import { captureFailure, enabled, freeMb, liveCount, logEvent, procSummary, state } from "./instrument.ts";

/**
 * Registra cada teste da suíte de interface (ver instrument.ts). Só entra com CALIXTO_INSTRUMENT definido (vitest.config.ts).
 * Observa apenas: não altera tempos, ordem nem resultado.
 */
if (enabled) {
  const started = new Map<string, number>();
  let baseline: Record<string, { n: number; mb: number }> | null = null;

  beforeEach(({ task }) => {
    const name = `${task.file?.name ?? "?"} > ${task.name}`;
    started.set(task.id, Date.now());
    state.task = { id: task.id, name: `${task.file?.name ?? "?"} > ${task.name}`, get result() { return task.result as never; } } as never;
    const procs = procSummary();
    baseline ??= procs; // primeira medição do arquivo = linha de base para detectar processos que ficam para trás
    logEvent("test-start", { test: name, freeMb: freeMb(), procs, timeoutMs: (task as { timeout?: number }).timeout ?? null });
  });

  // Ordem dos ganchos "list" (vitest.config.ts, só ao instrumentar): este afterEach roda ANTES do afterEach do arquivo de
  // teste, que fecha o aplicativo. Assim a captura de tela da falha (inclui timeout) ainda enxerga a janela aberta.
  afterEach(async ({ task }) => {
    const name = `${task.file?.name ?? "?"} > ${task.name}`;
    const t0 = started.get(task.id) ?? Date.now();
    try {
      // se o aplicativo foi fechado antes (caso normal), a captura com tela já foi feita no close(); senão, registra sem tela
      if (task.result?.state === "fail" && !state.captured.has(task.id)) {
        state.captured.add(task.id);
        await captureFailure(name, task.result?.errors?.[0] ?? "falhou");
      }
    } catch {
      // a instrumentação nunca muda o resultado do teste
    }
    const procs = procSummary();
    const delta: Record<string, number> = {};
    for (const k of new Set([...Object.keys(procs), ...Object.keys(baseline ?? {})])) delta[k] = (procs[k]?.n ?? 0) - (baseline?.[k]?.n ?? 0);
    logEvent("test-end", {
      test: name,
      state: task.result?.state ?? "?",
      durationMs: Date.now() - t0,
      freeMb: freeMb(),
      procs,
      deltaVsBaseline: delta,
      openApps: liveCount(),
    });
  });
}
