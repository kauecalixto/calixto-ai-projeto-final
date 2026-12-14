/**
 * Métricas do Language Engine para auditoria e diagnóstico. NUNCA guarda texto de prompt ou de resposta:
 * só contagens, idiomas, provedor, tamanhos e tempos.
 */
export interface MetricEvent {
  readonly direction: "outbound" | "inbound";
  readonly from: string;
  readonly to: string;
  readonly providerId: string | null;
  readonly translated: boolean;
  readonly fallback: boolean;
  readonly failed: boolean;
  readonly cacheHit: boolean;
  /** true se o texto (mascarado) saiu da máquina para um provedor externo. */
  readonly sentExternal: boolean;
  readonly tokensBefore: number;
  readonly tokensAfter: number;
  readonly tokenSource: "model" | "heuristic";
  readonly processMs: number;
  /** tokens gastos só para traduzir (provedor com IA), quando medido. */
  readonly translationTokens: number;
  readonly at: number;
}

export interface MetricsSnapshot {
  readonly translations: number;
  readonly failures: number;
  readonly fallbacks: number;
  readonly externalSends: number;
  readonly byLanguagePair: Readonly<Record<string, number>>;
  readonly byProvider: Readonly<Record<string, number>>;
  readonly tokensBefore: number;
  readonly tokensAfter: number;
  /** (antes - depois) / antes, em %, só dos eventos "outbound". Negativo = ficou maior. */
  /** Economia em %, só das mensagens medidas por tokenizador do modelo. null = nenhuma medição confiável ainda. */
  readonly savedPercent: number | null;
  /** quantas mensagens foram medidas por tokenizador do modelo / apenas estimadas */
  readonly measuredEvents: number;
  readonly estimatedEvents: number;
  readonly translationTokens: number;
  readonly avgLatencyMs: number;
  readonly cacheHitRate: number;
  readonly events: number;
}

export class Metrics {
  private readonly ring: MetricEvent[] = [];
  private readonly max: number;

  constructor(maxEvents = 200) {
    this.max = Math.max(1, Math.floor(maxEvents));
  }

  record(e: MetricEvent): void {
    this.ring.push(e);
    if (this.ring.length > this.max) this.ring.shift();
  }

  recent(n = 50): readonly MetricEvent[] {
    return this.ring.slice(-Math.max(0, n));
  }

  clear(): void {
    this.ring.length = 0;
  }

  snapshot(): MetricsSnapshot {
    const byLanguagePair: Record<string, number> = {};
    const byProvider: Record<string, number> = {};
    let translations = 0, failures = 0, fallbacks = 0, externalSends = 0;
    let before = 0, after = 0, translationTokens = 0, ms = 0, hits = 0, lookups = 0;
    let mBefore = 0, mAfter = 0, measuredEvents = 0, estimatedEvents = 0;
    for (const e of this.ring) {
      if (e.translated) {
        translations++;
        const pair = `${e.from}>${e.to}`;
        byLanguagePair[pair] = (byLanguagePair[pair] ?? 0) + 1;
      }
      if (e.providerId) byProvider[e.providerId] = (byProvider[e.providerId] ?? 0) + 1;
      if (e.failed) failures++;
      if (e.fallback) fallbacks++;
      if (e.sentExternal) externalSends++;
      if (e.direction === "outbound") {
        before += e.tokensBefore;
        after += e.tokensAfter;
        if (e.tokenSource === "model") {
          measuredEvents++;
          mBefore += e.tokensBefore;
          mAfter += e.tokensAfter;
        } else estimatedEvents++;
      }
      translationTokens += e.translationTokens;
      ms += e.processMs;
      if (e.providerId) {
        lookups++;
        if (e.cacheHit) hits++;
      }
    }
    return {
      translations, failures, fallbacks, externalSends, byLanguagePair, byProvider,
      tokensBefore: before, tokensAfter: after,
      savedPercent: measuredEvents === 0 || mBefore === 0 ? null : ((mBefore - mAfter) / mBefore) * 100,
      measuredEvents, estimatedEvents,
      translationTokens,
      avgLatencyMs: this.ring.length === 0 ? 0 : ms / this.ring.length,
      cacheHitRate: lookups === 0 ? 0 : hits / lookups,
      events: this.ring.length,
    };
  }
}
