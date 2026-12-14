import type { DetectedLang, Lang } from "./types.ts";
import { MARK_CLOSE, MARK_OPEN } from "./protect.ts";

export interface Detection {
  readonly lang: DetectedLang;
  /** 0..1. Abaixo de ~0.5 trate como incerto. */
  readonly confidence: number;
  readonly reason: "script" | "words" | "too-short" | "mixed";
}

type Latin = Exclude<Lang, "ja" | "zh">;

const STOP: Readonly<Record<Latin, readonly string[]>> = {
  en: "the and is are of to in that it for with as this on be by not or have from at but an was can will you your please should must when if what how which".split(" "),
  pt: "o a os as de da do das dos em no na nos nas um uma uns umas que e é para por com não nao se mais como mas ao aos seu sua você voce está esta são sao foi ser ter tem preciso favor deve quando qual quais isso este também".split(" "),
  es: "el la los las de del en un una unos unas que y es para por con no se más mas como pero al su sus usted está esta son fue ser tener tiene necesito favor debe cuando cuál este eso también".split(" "),
  fr: "le la les des du de un une et est pour par avec ne pas se plus comme mais au aux son sa vous être etre avoir doit quand quel quelle ce cette ça aussi dans sur il elle nous ils".split(" "),
  de: "der die das den dem des und ist für mit nicht sich mehr wie aber zu zum zur ein eine einen einem sie ich wir sein haben muss wenn welche dieser diese auch auf im von bitte".split(" "),
  it: "il lo la i gli le di del della dei delle in un una uno che e è per con non si più come ma al alla suo sua lei essere avere deve quando quale questo questa anche nel nella sono ho".split(" "),
};

const STOP_SETS: Record<Latin, Set<string>> = {
  en: new Set(STOP.en),
  pt: new Set(STOP.pt),
  es: new Set(STOP.es),
  fr: new Set(STOP.fr),
  de: new Set(STOP.de),
  it: new Set(STOP.it),
};

// letras que só existem (ou quase) em certos idiomas: reforço para textos curtos
const HINTS: ReadonlyArray<readonly [Latin, RegExp, number]> = [
  ["pt", /[ãõ]/gi, 2],
  ["es", /[ñ¿¡]/gi, 2],
  ["fr", /[êèàùâîôûœ]/gi, 1],
  ["de", /[äöüß]/gi, 2],
  ["it", /\b(?:perché|più|città|già)\b/gi, 2],
];

/** Tira o que não é linguagem natural: marcadores, URLs, caminhos, código e números. */
function naturalText(input: string): string {
  return input
    .replace(new RegExp(`${MARK_OPEN}\\d+${MARK_CLOSE}`, "g"), " ")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`\n]*`/g, " ")
    .replace(/\bhttps?:\/\/\S+/g, " ")
    .replace(/(?:[A-Za-z]:)?[\\/][\w.\\/-]+/g, " ")
    .replace(/[\d_]+/g, " ");
}

export function detectLanguage(input: string): Detection {
  const text = naturalText(String(input ?? ""));
  const kana = (text.match(/[぀-ヿㇰ-ㇿ]/g) ?? []).length;
  const han = (text.match(/[㐀-䶿一-鿿]/g) ?? []).length;
  const latin = (text.match(/[A-Za-zÀ-ÿ]/g) ?? []).length;
  const cjkLike = kana + han;
  if (cjkLike === 0 && latin < 3) return { lang: "und", confidence: 0, reason: "too-short" };
  if (cjkLike > 0 && cjkLike >= latin * 0.4) {
    if (kana > 0) return { lang: "ja", confidence: Math.min(1, 0.7 + kana / Math.max(cjkLike, 1) / 3), reason: "script" };
    return { lang: "zh", confidence: han >= 2 ? 0.85 : 0.6, reason: "script" };
  }
  const words = text.toLowerCase().match(/[a-zà-ÿ]+/g) ?? [];
  if (words.length < 2) return { lang: "und", confidence: 0, reason: "too-short" };
  const scores: Record<Latin, number> = { en: 0, pt: 0, es: 0, fr: 0, de: 0, it: 0 };
  const langs = Object.keys(scores) as Latin[];
  for (const w of words) for (const lang of langs) if (STOP_SETS[lang].has(w)) scores[lang] += 1;
  for (const [lang, re, weight] of HINTS) scores[lang] += (text.match(re)?.length ?? 0) * weight;
  const ranked = langs.map((l) => [l, scores[l]] as const).sort((a, b) => b[1] - a[1]);
  const best = ranked[0]?.[1] ?? 0;
  const second = ranked[1]?.[1] ?? 0;
  const bestLang = ranked[0]?.[0] ?? "en";
  if (best === 0) return { lang: "und", confidence: 0, reason: "words" };
  // palavras comuns a vários idiomas (a, e, de): só decide com margem
  const margin = (best - second) / Math.max(best, 1);
  const coverage = Math.min(1, best / Math.max(words.length * 0.35, 1));
  let confidence = Math.max(0, Math.min(1, 0.35 + margin * 0.4 + coverage * 0.25));
  // pouca evidência (poucas palavras) nunca é confiança alta, mesmo que todas apontem para o mesmo idioma
  if (words.length < 6 || best < 3) confidence = Math.min(confidence, 0.45);
  if (margin < 0.15 && second > 0) return { lang: bestLang, confidence: Math.min(confidence, 0.45), reason: "mixed" };
  return { lang: bestLang, confidence, reason: "words" };
}
