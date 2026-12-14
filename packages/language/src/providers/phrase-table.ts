import type { DetectedLang, Lang } from "../types.ts";
import { LANGUAGES } from "../types.ts";
import { NotSupportedError, type TranslateRequest, type TranslateResult, type TranslationProvider } from "../provider.ts";

type Table = Record<string, Record<Lang, string>>;

/** Respostas curtas e comuns que não precisam de modelo. Qualquer outra coisa é "não suportado". */
const TABLE: Table = {
  yes: { pt: "sim", en: "yes", es: "sí", fr: "oui", de: "ja", it: "sì", ja: "はい", zh: "是" },
  no: { pt: "não", en: "no", es: "no", fr: "non", de: "nein", it: "no", ja: "いいえ", zh: "否" },
  continue: { pt: "continue", en: "continue", es: "continúa", fr: "continue", de: "weiter", it: "continua", ja: "続けて", zh: "继续" },
  stop: { pt: "pare", en: "stop", es: "detente", fr: "arrête", de: "stopp", it: "fermati", ja: "止めて", zh: "停止" },
  thanks: { pt: "obrigado", en: "thanks", es: "gracias", fr: "merci", de: "danke", it: "grazie", ja: "ありがとう", zh: "谢谢" },
  retry: { pt: "tente de novo", en: "try again", es: "inténtalo de nuevo", fr: "réessaie", de: "versuch es noch einmal", it: "riprova", ja: "もう一度やって", zh: "再试一次" },
};

const norm = (s: string): string => s.normalize("NFC").trim().toLowerCase().replace(/[\s.!?。！？]+$/u, "");

export class PhraseTableProvider implements TranslationProvider {
  readonly id = "phrase-table";
  readonly kind = "deterministic" as const;
  private readonly index = new Map<string, string>(); // "lang|frase" → chave

  constructor() {
    for (const [key, row] of Object.entries(TABLE)) {
      for (const lang of LANGUAGES) this.index.set(`${lang}|${norm(row[lang])}`, key);
    }
  }

  supports(_from: DetectedLang, _to: Lang): boolean {
    return true;
  }

  available(): Promise<boolean> {
    return Promise.resolve(true);
  }

  translate(req: TranslateRequest): Promise<TranslateResult> {
    const text = norm(req.text);
    const langs: Lang[] = req.from === "und" ? [...LANGUAGES] : [req.from];
    for (const l of langs) {
      const key = this.index.get(`${l}|${text}`);
      const row = key ? TABLE[key] : undefined;
      if (row) return Promise.resolve({ text: row[req.to] });
    }
    return Promise.reject(new NotSupportedError("phrase not in table"));
  }
}
