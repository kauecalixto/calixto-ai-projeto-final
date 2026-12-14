/**
 * Compressão CONSERVADORA de prompt. Só remove o que é comprovadamente repetido ou vazio:
 *  1. parágrafos idênticos repetidos (mantém o primeiro; blocos de código contam como um parágrafo);
 *  2. a mesma frase repetida em sequência dentro do parágrafo;
 *  3. frases que são só cortesia ("Olá!", "Obrigado.", "Thanks!"), nunca se tiverem restrição ou ordem.
 * Nunca mexe em requisitos, restrições ou instruções de segurança: frase com palavra de restrição é intocável.
 */
export interface CompressionReport {
  readonly text: string;
  readonly removed: ReadonlyArray<{ kind: "duplicate-paragraph" | "repeated-sentence" | "pleasantry"; chars: number }>;
}

// Frase com uma destas palavras nunca é removida, nem como cortesia.
const CONSTRAINT_RE = new RegExp(
  [
    "n[ãa]o", "nunca", "jamais", "somente", "apenas", "s[óo]", "deve", "devem", "precisa", "obrigat[óo]ri", "proibid", "evite", "sempre", "antes", "depois", "at[ée]",
    "never", "don't", "do not", "must", "only", "always", "required", "forbidden", "avoid", "before", "after", "until", "without", "except",
    "nunca", "solo", "solamente", "debe", "obligatori", "prohibid", "sin ", "jamais", "ne pas", "seulement", "doit", "interdit", "sans ",
    "nicht", "nie ", "nur", "muss", "verboten", "ohne", "mai ", "solo", "deve", "vietato", "senza",
    "しない", "ない", "必ず", "のみ", "禁止", "不要", "不能", "必须", "仅", "只", "禁止", "切勿",
    "password", "senha", "secret", "token", "segurança", "security", "permiss", "permission", "delete", "apagar", "remover", "remove", "drop ",
  ].join("|"),
  "iu",
);

const PLEASANTRY_RE =
  /^(?:ol[áa]|oi|bom dia|boa tarde|boa noite|obrigad[oa]|valeu|hello|hi|hey|thanks|thank you|thx|hola|gracias|bonjour|merci|hallo|danke|ciao|grazie)[\s,!.¡]*$/iu;

function splitParagraphs(text: string): string[] {
  const out: string[] = [];
  let cur: string[] = [];
  let inFence = false;
  for (const line of text.split("\n")) {
    if (/^\s*(?:```|~~~)/.test(line)) inFence = !inFence;
    if (!inFence && line.trim() === "" && !/^\s*(?:```|~~~)/.test(line)) {
      if (cur.length) out.push(cur.join("\n"));
      cur = [];
    } else cur.push(line);
  }
  if (cur.length) out.push(cur.join("\n"));
  return out;
}

const key = (s: string): string => s.replace(/\s+/g, " ").trim().toLowerCase();

function splitSentences(p: string): string[] {
  return p.match(/[^.!?。！？\n]+(?:[.!?。！？]+|\n|$)/gu) ?? [p];
}

export function compressPrompt(input: string): CompressionReport {
  const removed: Array<{ kind: "duplicate-paragraph" | "repeated-sentence" | "pleasantry"; chars: number }> = [];
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const para of splitParagraphs(String(input ?? "").replace(/\r\n?/g, "\n"))) {
    const k = key(para);
    if (k.length >= 12 && seen.has(k)) {
      removed.push({ kind: "duplicate-paragraph", chars: para.length });
      continue;
    }
    seen.add(k);
    // blocos de código ficam exatamente como estão
    if (/^\s*(?:```|~~~)/.test(para)) {
      kept.push(para);
      continue;
    }
    const sentences = splitSentences(para);
    const out: string[] = [];
    let prev = "";
    for (const s of sentences) {
      const sk = key(s);
      if (sk.length >= 8 && sk === prev) {
        removed.push({ kind: "repeated-sentence", chars: s.length });
        continue;
      }
      prev = sk;
      if (sentences.length > 1 && PLEASANTRY_RE.test(s.trim()) && !CONSTRAINT_RE.test(s)) {
        removed.push({ kind: "pleasantry", chars: s.length });
        continue;
      }
      out.push(s);
    }
    const joined = out.join("").trim();
    if (joined) kept.push(joined);
  }
  return { text: kept.join("\n\n"), removed };
}
