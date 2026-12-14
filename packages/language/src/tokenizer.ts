import type { DetectedLang } from "./types.ts";

export interface TokenEstimate {
  readonly tokens: number;
  /** "model" = contador registrado para o modelo; "heuristic" = estimativa por caracteres (NÃO é exata). */
  readonly source: "model" | "heuristic";
}

export type TokenizerFn = (text: string) => number;

const registered = new Map<string, TokenizerFn>();

/** Registra um tokenizador real para os modelos cujo id começa com `modelPrefix` (ex.: "gpt-", "claude-"). */
export function registerTokenizer(modelPrefix: string, fn: TokenizerFn): void {
  if (!modelPrefix) throw new Error("modelPrefix must not be empty");
  registered.set(modelPrefix, fn);
}

export function clearTokenizers(): void {
  registered.clear();
}

// Caracteres por token (aproximação para texto comum; calibrar com tokenizador real quando houver).
const CHARS_PER_TOKEN: Readonly<Record<string, number>> = {
  en: 4.0, pt: 3.3, es: 3.4, fr: 3.4, de: 3.1, it: 3.4, und: 3.6,
};
/**
 * Tokens por caractere de japonês/chinês. Medido contra o tokenizador do Qwen2.5 (LM Studio, 2026-11-18), amostra
 * PEQUENA (1 frase de cada): japonês 0,545 (24 tokens / 44 caracteres) e chinês 0,583 (14 / 24). 0,7 fica um pouco acima
 * de propósito (estima 1,14x-1,25x o real) e substitui o 1,2 anterior, que errava ~2x. Outros tokenizadores (Claude, GPT...)
 * diferem: por isso a estimativa é rotulada "heuristic" e NUNCA vira porcentagem de economia (ver TokenReport.deltaPercent).
 */
export const CJK_TOKENS_PER_CHAR = 0.7;

function heuristic(text: string, lang: DetectedLang | undefined): number {
  if (!text) return 0;
  const cjk = (text.match(/[぀-ヿ㐀-䶿一-鿿ㇰ-ㇿ]/g) ?? []).length;
  const rest = text.length - cjk;
  const cpt = CHARS_PER_TOKEN[lang ?? "und"] ?? 3.6;
  // linhas com muitos símbolos (código, JSON) gastam mais tokens por caractere
  let symbolic = 0;
  for (const line of text.split("\n")) {
    const sym = (line.match(/[{}[\]()<>;=:,"'`\\/|&*+#$%^~_-]/g) ?? []).length;
    if (line.length > 0 && sym / line.length > 0.2) symbolic += line.length;
  }
  const plain = Math.max(0, rest - symbolic);
  return Math.max(1, Math.ceil(plain / cpt + symbolic / 2.6 + cjk * CJK_TOKENS_PER_CHAR));
}

export function estimateTokens(text: string, opts: { lang?: DetectedLang; model?: string } = {}): TokenEstimate {
  const s = String(text ?? "");
  if (opts.model) {
    for (const [prefix, fn] of registered) {
      if (opts.model.startsWith(prefix)) {
        try {
          const n = fn(s);
          if (Number.isFinite(n) && n >= 0) return { tokens: Math.ceil(n), source: "model" };
        } catch {
          // tokenizador do modelo falhou: cai na estimativa
        }
      }
    }
  }
  return { tokens: heuristic(s, opts.lang), source: "heuristic" };
}

/** Custo em dólares para `tokens` a `usdPerMillion` por milhão de tokens. */
export function estimateCostUsd(tokens: number, usdPerMillion: number): number {
  if (!Number.isFinite(tokens) || !Number.isFinite(usdPerMillion) || tokens < 0 || usdPerMillion < 0) return 0;
  return (tokens / 1_000_000) * usdPerMillion;
}
