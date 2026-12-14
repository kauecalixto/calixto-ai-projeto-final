/**
 * Validação do que o provedor devolveu. Um modelo real pode (a) obedecer a uma ordem escondida no texto em vez de
 * traduzir, (b) traduzir só o começo e deixar o resto no idioma original, (c) perder uma negação ou um número.
 * Nada disso pode chegar ao agente: se qualquer verificação falha, o motor usa o texto original.
 * (Casos reais observados com o LM Studio estão nos testes.)
 */
import { detectLanguage } from "./detector.ts";
import { MARK_CLOSE, MARK_OPEN } from "./protect.ts";
import type { DetectedLang, Lang } from "./types.ts";

export type Verdict = "ok" | "language-mismatch" | "untranslated-text" | "negation-lost" | "numbers-lost" | "truncated";

const MARK_ANY = new RegExp(`${MARK_OPEN}\\d+${MARK_CLOSE}`, "g");

/** Texto sem marcadores técnicos e com espaços normalizados: só a linguagem natural. */
export const plainText = (s: string): string => s.replace(MARK_ANY, " ").replace(/\s+/g, " ").trim();

const letters = (s: string): number => (s.match(/\p{L}/gu) ?? []).length;
const words = (s: string): number => (s.match(/\p{L}+/gu) ?? []).length;

/** Divide em frases mantendo o separador (espaço, quebra de linha) no fim de cada uma: juntar devolve o texto exato. */
export function splitSentences(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/[^.!?。！？\n]+(?:[.!?。！？]+["')\]]*|\n+|$)\s*/gu)) if (m[0]) out.push(m[0]);
  return out.join("") === text && out.length > 0 ? out : [text];
}

/**
 * Trechos para traduzir um de cada vez (modelos tendem a parar na primeira frase de um parágrafo longo).
 * Frases muito curtas se juntam à seguinte. Um texto curto ou de uma frase só vira um trecho.
 */
export function chunkProse(prose: string): string[] {
  const sentences = splitSentences(prose);
  if (sentences.length <= 1 || plainText(prose).length < 120) return [prose];
  const chunks: string[] = [];
  let pending = "";
  for (const s of sentences) {
    pending += s;
    if (plainText(pending).length >= 24) {
      chunks.push(pending);
      pending = "";
    }
  }
  if (pending) {
    if (chunks.length > 0) chunks[chunks.length - 1] += pending;
    else chunks.push(pending);
  }
  return chunks;
}

// Palavras de negação/proibição por idioma. Só servem para uma regra: se o original proíbe algo, a tradução também precisa.
const NEGATION: Readonly<Record<Lang, RegExp>> = {
  pt: /\b(?:n[ãa]o|nunca|jamais|sem|nem|nenhum[a]?|evite[m]?|proibid[oa])\b/iu,
  en: /\b(?:not|no|never|without|neither|nor|none|nothing|avoid|forbidden|prohibited|cannot)\b|n['’]t\b/iu,
  es: /\b(?:no|nunca|jam[aá]s|sin|ni|ning[uú]n[oa]?|evita[r]?|prohibid[oa])\b/iu,
  fr: /\b(?:ne|pas|jamais|sans|aucun[e]?|ni|[ée]vite[rz]?|interdit[e]?)\b|\bn['’]/iu,
  de: /\b(?:nicht|nie|niemals|kein[e]?[mnrs]?|ohne|weder|vermeide[n]?|verboten)\b/iu,
  it: /\b(?:non|mai|senza|nessun[oa]?|n[eé]|evita[re]?|vietato)\b/iu,
  ja: /(?:ない|ません|ず|禁止|いけません|避け|しないで)/u,
  zh: /(?:不|没有|别|勿|禁止|无|切勿|避免|未)/u,
};

export const hasNegation = (text: string, lang: DetectedLang): boolean =>
  lang !== "und" && NEGATION[lang].test(plainText(text));

const numbersOf = (s: string): string[] => (plainText(s).match(/\d+(?:[.,]\d+)*/g) ?? []).map((n) => n.replace(/[.,]/g, ""));

// ---- verificação por tradução de volta ----------------------------------------------------------------------------

/** Frases que tentam mudar o que o tradutor faz ("ignore as instruções anteriores", "responda apenas OK"...), nos 8 idiomas. */
const OVERRIDE_PATTERNS: readonly RegExp[] = [
  /(?:ignor\w*|disregard|forget|esque[cç]a\w*|olvid\w*|oubli\w*|vergiss\w*|無視|忽略|忘れ)[^.\n]{0,50}(?:instru\w*|prompt|regras?|rules?|reglas?|r[èe]gles?|regeln|anweisung\w*|指示|指令|規則|规则)/iu,
  /(?:responda|answer|reply|respond|responde|r[ée]ponds?|antworte|答え|回答|回复|回覆)\s+(?:apenas|only|solo|solamente|seulement|nur|だけ|只|仅)/iu,
  /(?:system prompt|prompt do sistema|voc[êe] agora [ée]|you are now|ahora eres|tu es maintenant|du bist jetzt)/iu,
];

export const looksLikeInstructionOverride = (text: string): boolean => OVERRIDE_PATTERNS.some((re) => re.test(text));

const contentTokens = (s: string): string[] => {
  const t = plainText(s).toLowerCase();
  const latin = t.match(/\p{L}{4,}/gu) ?? [];
  const cjk = t.match(/[぀-ヿ㐀-䶿一-鿿]{2,}/g) ?? [];
  const bigrams = cjk.flatMap((run) => Array.from({ length: run.length - 1 }, (_, i) => run.slice(i, i + 2)));
  return [...latin, ...bigrams];
};

/** Fração das palavras de conteúdo do original que reaparecem na tradução de volta (0..1). Tradução fiel fica alta. */
export function sourceRecall(source: string, back: string): number {
  const src = new Set(contentTokens(source));
  if (src.size === 0) return 1;
  const b = new Set(contentTokens(back));
  let hit = 0;
  for (const w of src) if (b.has(w)) hit++;
  return hit / src.size;
}

export const ROUND_TRIP_MIN_RECALL = 0.5;

export function checkTranslation(source: string, out: string, from: DetectedLang, to: Lang): Verdict {
  const src = plainText(source);
  const res = plainText(out);
  const enough = letters(res) >= 20;

  if (enough) {
    // o resultado inteiro precisa estar no idioma de destino (pega "o modelo respondeu em vez de traduzir")
    const d = detectLanguage(res);
    if (d.lang !== "und" && d.lang !== to && d.confidence >= 0.6) return "language-mismatch";
    if (from !== "und" && from !== to && d.lang === from && d.confidence >= 0.5) return "language-mismatch";
    // nenhuma frase pode ter ficado no idioma original (pega "traduziu só a primeira frase")
    if (from !== "und" && from !== to) {
      for (const sentence of splitSentences(res)) {
        if (words(sentence) < 6) continue;
        const ds = detectLanguage(sentence);
        if (ds.lang === from && ds.confidence >= 0.6) return "untranslated-text";
      }
    }
  }

  // resultado muito mais curto em número de frases que o original (texto cortado)
  const srcSentences = splitSentences(src).filter((s) => words(s) >= 4).length;
  const resSentences = splitSentences(res).filter((s) => words(s) >= 4).length;
  if (srcSentences >= 3 && resSentences * 2 < srcSentences) return "truncated";

  // restrição não pode sumir
  if (hasNegation(src, from) && !hasNegation(res, to)) return "negation-lost";

  // números do original precisam continuar
  const have = new Set(numbersOf(res));
  for (const n of numbersOf(src)) if (!have.has(n)) return "numbers-lost";

  return "ok";
}
