import { TokenBudget } from "./budget.ts";
import { TranslationCache } from "./cache.ts";
import { compressPrompt } from "./compressor.ts";
import { detectLanguage, type Detection } from "./detector.ts";
import { Glossary } from "./glossary.ts";
import { Metrics } from "./metrics.ts";
import { normalizeProse } from "./normalizer.ts";
import { MARK_CLOSE, MARK_OPEN, markersIntact, protectTechnical, restoreTechnical, type Protected, type ProtectedSpan } from "./protect.ts";
import { ProviderRegistry, type ProviderPolicy } from "./provider.ts";
import { PhraseTableProvider } from "./providers/phrase-table.ts";
import { estimateCostUsd, estimateTokens } from "./tokenizer.ts";
import type { DetectedLang, Lang } from "./types.ts";
import { reflowTerminalText } from "./reflow.ts";
import { ROUND_TRIP_MIN_RECALL, checkTranslation, chunkProse, looksLikeInstructionOverride, plainText, sourceRecall } from "./validate.ts";

export type FallbackReason =
  | "no-provider" | "markers-lost" | "glossary-violated" | "length-suspicious" | "engine-error"
  // o provedor respondeu, mas o resultado não é uma tradução fiel (verificado em validate.ts)
  | "language-mismatch" | "untranslated-text" | "negation-lost" | "numbers-lost" | "truncated" | "verification-failed";

/** Verificação por tradução de volta: "suspicious" = só quando o texto parece tentar mudar as instruções do tradutor. */
export type VerifyMode = "off" | "suspicious" | "always";

interface ChunkResult {
  readonly text: string;
  readonly tokens: number;
  readonly providerId: string | null;
  readonly external: boolean;
  readonly cached: boolean;
  /** só quando veio do provedor: vai ao cache depois que o resultado INTEIRO passar na validação */
  readonly key?: string;
  readonly raw?: string;
}

class ChunkError extends Error {
  readonly reason: FallbackReason;
  readonly providerId: string | null;
  readonly tokens: number;
  constructor(reason: FallbackReason, providerId: string | null, tokens: number) {
    super(reason);
    this.name = "ChunkError";
    this.reason = reason;
    this.providerId = providerId;
    this.tokens = tokens;
  }
}

const CHUNK_CONCURRENCY = 3;

export interface TokenReport {
  readonly before: number;
  readonly after: number;
  /**
   * (antes - depois) / antes * 100, SÓ quando os dois lados foram medidos por um tokenizador do modelo.
   * Com estimativa (heurística) é null: não se apresenta economia percentual sem medição confiável.
   */
  readonly deltaPercent: number | null;
  /** O mesmo cálculo sobre a estimativa. Serve para diagnóstico; NÃO é economia comprovada. */
  readonly estimatedDeltaPercent: number;
  /** true = medido pelo tokenizador do modelo; false = estimativa por caracteres. */
  readonly reliable: boolean;
  readonly source: "model" | "heuristic";
}

export interface PipelineResult {
  /** O que deve ser enviado ao terminal (saída) ou mostrado ao usuário (entrada). */
  readonly text: string;
  /** O texto original, sempre preservado e intacto. */
  readonly original: string;
  readonly detected: Detection;
  readonly from: DetectedLang;
  readonly to: Lang | null;
  readonly translated: boolean;
  readonly optimized: boolean;
  readonly providerId: string | null;
  readonly cacheHit: boolean;
  readonly fallbackReason: FallbackReason | null;
  readonly glossaryOk: boolean;
  readonly tokens: TokenReport;
  /** tokens que o provedor gastou só para traduzir (0 se tabela, cache ou sem tradução). */
  readonly translationTokens: number;
  readonly costUsd: { readonly before: number; readonly after: number } | null;
  readonly ms: number;
  readonly compression: { readonly removedChars: number; readonly removedKinds: readonly string[] };
  readonly budget: { readonly allowed: boolean; readonly warn: boolean } | null;
}

export interface OutboundOptions {
  readonly userLang: Lang;
  /** "original" = não traduzir para este agente (ex.: shell). */
  readonly agentLang: Lang | "original";
  readonly translate: boolean;
  readonly optimize: boolean;
  readonly model?: string;
  readonly scope?: string;
  readonly allowExternal?: boolean;
  /** Projeto privado: nenhum provedor externo é usado, mesmo que permitido. */
  readonly privateProject?: boolean;
  readonly providerOrder?: readonly string[];
  readonly sourceLang?: Lang;
  readonly timeoutMs?: number;
  readonly usdPerMillion?: number;
  /** Padrão "suspicious". */
  readonly verify?: VerifyMode;
}

export interface InboundOptions {
  readonly userLang: Lang;
  readonly agentLang: Lang | "original";
  readonly translate: boolean;
  readonly model?: string;
  readonly allowExternal?: boolean;
  readonly privateProject?: boolean;
  readonly providerOrder?: readonly string[];
  readonly timeoutMs?: number;
  readonly verify?: VerifyMode;
  /** Largura (colunas) do terminal de onde o texto veio: usada para religar linhas que o próprio terminal quebrou. */
  readonly wrapWidth?: number;
}

export interface EngineDeps {
  readonly registry?: ProviderRegistry;
  readonly glossary?: Glossary;
  readonly cache?: TranslationCache;
  readonly metrics?: Metrics;
  readonly budget?: TokenBudget;
  readonly now?: () => number;
}

const CJK_RE = /[぀-ヿ㐀-䶿一-鿿]/;

/** Há linguagem natural para traduzir? (marcadores e pontuação não contam) */
function hasNaturalText(protectedText: string): boolean {
  const stripped = protectedText.replace(new RegExp(`${MARK_OPEN}\\d+${MARK_CLOSE}`, "g"), " ");
  return (stripped.match(/\p{L}/gu) ?? []).length >= 2;
}

/** Linhas de "moldura" de terminal (bordas, barras, spinners) não são linguagem: ficam como estão. */
function protectDecorLines(p: Protected): Protected {
  const spans: ProtectedSpan[] = [...p.spans];
  const lines = p.text.split("\n").map((line) => {
    const bare = line.replace(new RegExp(`${MARK_OPEN}\\d+${MARK_CLOSE}`, "g"), "").replace(/\s/g, "");
    if (bare.length < 3) return line;
    const letters = (bare.match(/\p{L}/gu) ?? []).length;
    if (letters / bare.length >= 0.4) return line;
    const id = spans.length;
    spans.push({ id, kind: "identifier", text: line });
    return `${MARK_OPEN}${id}${MARK_CLOSE}`;
  });
  return { text: lines.join("\n"), spans };
}

function lengthSuspicious(source: string, translated: string): boolean {
  if (CJK_RE.test(source) || CJK_RE.test(translated)) return false;
  const letters = (source.match(/\p{L}/gu) ?? []).length;
  if (letters < 20) return false;
  const ratio = translated.length / Math.max(source.length, 1);
  return ratio < 0.25 || ratio > 4;
}

export class LanguageEngine {
  readonly registry: ProviderRegistry;
  readonly glossary: Glossary;
  readonly cache: TranslationCache;
  readonly metrics: Metrics;
  readonly budget: TokenBudget;
  private readonly now: () => number;

  constructor(deps: EngineDeps = {}) {
    this.registry = deps.registry ?? new ProviderRegistry();
    if (!deps.registry) this.registry.register(new PhraseTableProvider());
    this.glossary = deps.glossary ?? new Glossary();
    this.cache = deps.cache ?? new TranslationCache();
    this.metrics = deps.metrics ?? new Metrics();
    this.budget = deps.budget ?? new TokenBudget();
    this.now = deps.now ?? Date.now;
  }

  /**
   * Traduz o resultado de volta ao idioma original e confere se o que volta se parece com o que o usuário escreveu.
   * Falha (ok = false) se o provedor não responde: sem confirmação, o motor prefere o texto original.
   */
  private async verifyRoundTrip(
    sourceProse: string,
    candidate: string,
    from: DetectedLang,
    to: Lang,
    policy: ProviderPolicy,
  ): Promise<{ ok: boolean; tokens: number; external: boolean }> {
    if (from === "und") return { ok: false, tokens: 0, external: false };
    try {
      const r = await this.registry.translate({ text: candidate, from: to, to: from, glossary: [] }, policy);
      return {
        ok: sourceRecall(sourceProse, r.result.text) >= ROUND_TRIP_MIN_RECALL,
        tokens: r.result.tokensUsed ?? 0,
        external: r.kind === "external",
      };
    } catch {
      return { ok: false, tokens: 0, external: false };
    }
  }

  /** Traduz um trecho (uma frase ou um texto curto). Espaços nas pontas voltam como estavam. Lança ChunkError se algo não serve. */
  private async translateChunk(
    chunk: string,
    from: DetectedLang,
    to: Lang,
    spans: readonly ProtectedSpan[],
    policy: ProviderPolicy,
  ): Promise<ChunkResult> {
    const lead = /^\s*/.exec(chunk)?.[0] ?? "";
    const trail = /\s*$/.exec(chunk)?.[0] ?? "";
    const core = chunk.slice(lead.length, Math.max(lead.length, chunk.length - trail.length));
    // só marcadores e pontuação: nada a traduzir
    if (!hasNaturalText(core)) return { text: chunk, tokens: 0, providerId: null, external: false, cached: false };

    const key = TranslationCache.key(from, to, "any", core);
    const hit = this.cache.get(key);
    if (hit !== undefined) return { text: lead + hit + trail, tokens: 0, providerId: "cache", external: false, cached: true };

    let r;
    try {
      // glossário vazio de propósito: os termos já são marcadores e a lista não deve chegar ao provedor
      r = await this.registry.translate({ text: core, from, to, glossary: [] }, policy);
    } catch {
      throw new ChunkError("no-provider", null, 0);
    }
    const out = r.result.text.trim();
    const tokens = r.result.tokensUsed ?? 0;
    const used = spans.filter((s) => core.includes(`${MARK_OPEN}${s.id}${MARK_CLOSE}`));
    if (!markersIntact(out, used)) throw new ChunkError("markers-lost", r.providerId, tokens);
    return { text: lead + out + trail, tokens, providerId: r.providerId, external: r.kind === "external", cached: false, key, raw: out };
  }

  /** Instrução do usuário → o que vai ao agente. Nunca lança: em qualquer falha devolve o original. */
  async prepareOutbound(text: string, o: OutboundOptions): Promise<PipelineResult> {
    const target: Lang | null = o.agentLang === "original" ? null : o.agentLang;
    return this.run(String(text ?? ""), "outbound", {
      to: target,
      translate: o.translate && target !== null,
      optimize: o.optimize,
      fallbackFrom: o.userLang,
      sourceLang: o.sourceLang,
      model: o.model,
      scope: o.scope,
      allowExternal: Boolean(o.allowExternal) && !o.privateProject,
      providerOrder: o.providerOrder,
      timeoutMs: o.timeoutMs,
      usdPerMillion: o.usdPerMillion,
      verify: o.verify ?? "suspicious",
      decor: false,
    });
  }

  /** Resposta do agente → o que o usuário vê. O texto original continua em `original`. */
  async processInbound(text: string, o: InboundOptions): Promise<PipelineResult> {
    return this.run(String(text ?? ""), "inbound", {
      to: o.userLang,
      translate: o.translate && o.agentLang !== "original",
      optimize: false,
      fallbackFrom: o.agentLang === "original" ? undefined : o.agentLang,
      sourceLang: undefined,
      model: o.model,
      scope: undefined,
      allowExternal: Boolean(o.allowExternal) && !o.privateProject,
      providerOrder: o.providerOrder,
      timeoutMs: o.timeoutMs,
      usdPerMillion: undefined,
      verify: o.verify ?? "suspicious",
      decor: true,
      wrapWidth: o.wrapWidth ?? 80,
    });
  }

  private async run(
    original: string,
    direction: "outbound" | "inbound",
    c: {
      to: Lang | null; translate: boolean; optimize: boolean; fallbackFrom: Lang | undefined; sourceLang: Lang | undefined;
      model: string | undefined; scope: string | undefined; allowExternal: boolean; providerOrder: readonly string[] | undefined;
      timeoutMs: number | undefined; usdPerMillion: number | undefined; verify: VerifyMode; decor: boolean;
      wrapWidth?: number;
    },
  ): Promise<PipelineResult> {
    const start = this.now();
    const detected = detectLanguage(original);
    const from: DetectedLang = c.sourceLang ?? (detected.confidence >= 0.5 ? detected.lang : (c.fallbackFrom ?? "und"));
    let text = original;
    let translated = false;
    let optimized = false;
    let providerId: string | null = null;
    let cacheHit = false;
    let sentExternal = false;
    let fallbackReason: FallbackReason | null = null;
    let glossaryOk = true;
    let translationTokens = 0;
    let removedChars = 0;
    const removedKinds = new Set<string>();

    try {
      if (c.translate || c.optimize) {
        // resposta de agente (texto da tela do terminal): religa as quebras de linha do próprio terminal antes de traduzir
        const source = c.decor ? reflowTerminalText(original, c.wrapWidth ?? 80) : original;
        let p = protectTechnical(source, this.glossary.protectRules());
        if (c.decor) p = protectDecorLines(p);
        let prose = p.text;
        if (c.optimize) {
          const comp = compressPrompt(normalizeProse(prose));
          prose = comp.text;
          for (const r of comp.removed) {
            removedChars += r.chars;
            removedKinds.add(r.kind);
          }
          optimized = true;
        }

        // idioma incerto não é traduzido: melhor enviar o original do que traduzir de um idioma errado
        const needTranslate = c.translate && c.to !== null && from !== "und" && from !== c.to && hasNaturalText(prose);
        let body = prose;
        if (needTranslate && c.to !== null) {
          const to = c.to;
          const policy: ProviderPolicy = {
            allowExternal: c.allowExternal,
            ...(c.providerOrder ? { order: c.providerOrder } : {}),
            ...(c.timeoutMs ? { timeoutMs: c.timeoutMs } : {}),
          };
          // Texto com várias frases: um trecho por frase (o modelo real traduzia só a primeira e deixava o resto).
          const chunks = chunkProse(prose);
          const results: Array<ChunkResult | undefined> = new Array(chunks.length).fill(undefined);
          const state: { failure: FallbackReason | null; next: number } = { failure: null, next: 0 };
          const worker = async (): Promise<void> => {
            while (state.failure === null) {
              const i = state.next++;
              if (i >= chunks.length) return;
              try {
                results[i] = await this.translateChunk(chunks[i] ?? "", from, to, p.spans, policy);
              } catch (e) {
                if (e instanceof ChunkError) {
                  state.failure = e.reason;
                  translationTokens += e.tokens;
                  providerId = e.providerId ?? providerId;
                } else state.failure = "no-provider";
                return;
              }
            }
          };
          await Promise.all(Array.from({ length: Math.min(CHUNK_CONCURRENCY, chunks.length) }, () => worker()));

          // contabilidade do que foi feito: continua registrada mesmo se a tradução for descartada (o custo foi real)
          const done = results.filter((r): r is ChunkResult => r !== undefined);
          for (const r of done) {
            translationTokens += r.tokens;
            if (r.external) sentExternal = true;
          }
          const real = done.find((r) => r.providerId !== null && !r.cached);
          if (real) providerId = real.providerId;
          else if (done.length > 0 && done.every((r) => r.cached || r.providerId === null) && done.some((r) => r.cached)) {
            providerId = "cache";
            cacheHit = true;
          }

          if (state.failure !== null) fallbackReason = state.failure;
          else {
            const candidate = done.map((r) => r.text).join("");
            const spansUsed = p.spans.filter((s) => prose.includes(`${MARK_OPEN}${s.id}${MARK_CLOSE}`));
            const restored = restoreTechnical(candidate, p.spans);
            if (!markersIntact(candidate, spansUsed)) fallbackReason = "markers-lost";
            else if (!this.glossary.validate(original, restored).ok) {
              fallbackReason = "glossary-violated";
              glossaryOk = false;
            } else if (lengthSuspicious(prose, candidate)) fallbackReason = "length-suspicious";
            else {
              const verdict = checkTranslation(prose, candidate, from, to);
              if (verdict !== "ok") fallbackReason = verdict;
              else {
                // Verificação por tradução de volta: pega o modelo que OBEDECEU a uma ordem escondida em vez de traduzir.
                let verified = true;
                if (c.verify === "always" || (c.verify === "suspicious" && looksLikeInstructionOverride(plainText(prose)))) {
                  const back = await this.verifyRoundTrip(prose, candidate, from, to, policy);
                  translationTokens += back.tokens;
                  if (back.external) sentExternal = true;
                  verified = back.ok;
                }
                if (!verified) fallbackReason = "verification-failed";
                else {
                  body = candidate;
                  translated = true;
                  for (const r of done) if (r.key !== undefined && r.raw !== undefined) this.cache.set(r.key, r.raw);
                }
              }
            }
          }
        }
        // sem tradução e sem otimização efetiva: o original sai exatamente como entrou
        text = translated || optimized ? restoreTechnical(body, p.spans) : original;
        if (!translated && optimized && text.trim() === "") text = original;
      }
    } catch {
      text = original;
      translated = false;
      optimized = false;
      fallbackReason = "engine-error";
    }

    const toLang: Lang | null = translated ? c.to : null;
    const tb = estimateTokens(original, { lang: from, ...(c.model ? { model: c.model } : {}) });
    const ta = estimateTokens(text, { lang: toLang ?? from, ...(c.model ? { model: c.model } : {}) });
    const estimatedDeltaPercent = tb.tokens === 0 ? 0 : ((tb.tokens - ta.tokens) / tb.tokens) * 100;
    const reliable = tb.source === "model" && ta.source === "model";
    // custo também só com medição confiável: custo em dinheiro calculado sobre estimativa enganaria
    const costUsd = reliable && c.usdPerMillion !== undefined
      ? { before: estimateCostUsd(tb.tokens, c.usdPerMillion), after: estimateCostUsd(ta.tokens + translationTokens, c.usdPerMillion) }
      : null;

    let budget: PipelineResult["budget"] = null;
    if (c.scope && direction === "outbound") {
      const chk = this.budget.check(c.scope, ta.tokens);
      budget = { allowed: chk.allowed, warn: chk.warn };
      if (chk.allowed) this.budget.record(c.scope, ta.tokens);
    }

    const ms = Math.max(0, this.now() - start);
    this.metrics.record({
      direction, from, to: c.to ?? "-", providerId, translated, fallback: fallbackReason !== null,
      failed: fallbackReason !== null && c.translate, cacheHit, sentExternal,
      tokensBefore: tb.tokens, tokensAfter: ta.tokens, tokenSource: ta.source, processMs: ms, translationTokens, at: start,
    });

    return {
      text, original, detected, from, to: toLang, translated, optimized, providerId, cacheHit, fallbackReason, glossaryOk,
      tokens: { before: tb.tokens, after: ta.tokens, deltaPercent: reliable ? estimatedDeltaPercent : null, estimatedDeltaPercent, reliable, source: ta.source },
      translationTokens, costUsd, ms, compression: { removedChars, removedKinds: [...removedKinds] }, budget,
    };
  }
}
