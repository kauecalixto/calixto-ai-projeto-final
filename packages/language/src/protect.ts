/**
 * Proteção dos elementos técnicos: tudo o que NÃO pode ser traduzido (nem visto por um provedor externo)
 * sai do texto, vira um marcador ⟦n⟧ e volta intacto depois. Se algum marcador se perder, o chamador usa o original.
 */
export type ProtectedKind =
  | "code-block" | "inline-code" | "url" | "path" | "command" | "json" | "sql" | "stack-trace"
  | "error" | "regex" | "identifier" | "flag" | "env" | "secret" | "email" | "uuid" | "glossary";

export interface ProtectedSpan {
  readonly id: number;
  readonly kind: ProtectedKind;
  readonly text: string;
}

export interface Protected {
  /** Texto com marcadores no lugar dos trechos técnicos. */
  readonly text: string;
  readonly spans: readonly ProtectedSpan[];
}

export interface ExtraRule {
  readonly kind: ProtectedKind;
  readonly re: RegExp;
}

export const MARK_OPEN = "\u27e6"; // ⟦
export const MARK_CLOSE = "\u27e7"; // ⟧
const MARK_RE = /\u27e6(\d+)\u27e7/g;

interface Rule {
  readonly kind: ProtectedKind;
  readonly re: RegExp;
}

// Blocos de código primeiro (podem conter qualquer coisa); o resto roda depois do JSON/YAML em bloco.
const FIRST: readonly Rule[] = [
  { kind: "code-block", re: /```[\s\S]*?```|~~~[\s\S]*?~~~/g },
  { kind: "inline-code", re: /`[^`\n]+`/g },
];

const REST: readonly Rule[] = [
  // segredos nunca chegam a um provedor: chaves de API, tokens, JWT, chaves privadas
  { kind: "secret", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g },
  { kind: "secret", re: /\b(?:sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|xox[abprs]-[A-Za-z0-9-]{10,})\b/g },
  { kind: "secret", re: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g },
  { kind: "secret", re: /\b(?:password|passwd|senha|secret|token|api[_-]?key)\s*[=:]\s*\S{4,}/gi },
  // pontuação no fim ("...x=1.") é da frase, não da URL: fica fora, senão a tradução ganha um ponto duplicado
  { kind: "url", re: /\b(?:https?|ftp|file|wss?):\/\/[^\s<>"')\]]*[^\s<>"')\].,;:!?]/g },
  { kind: "email", re: /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g },
  { kind: "uuid", re: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi },
  // stack traces e mensagens de erro (linha inteira)
  { kind: "stack-trace", re: /^[ \t]*at [^\n]*(?:\([^)\n]*:\d+(?::\d+)?\)|:\d+:\d+)[^\n]*$/gm },
  { kind: "stack-trace", re: /^[ \t]*File "[^"\n]+", line \d+[^\n]*$/gm },
  { kind: "stack-trace", re: /^Traceback \(most recent call last\):$/gm },
  { kind: "error", re: /^[ \t]*[A-Za-z_.]*(?:Error|Exception|Warning|Fatal)(?:\s*\[[^\]\n]*\])?:[^\n]*$/gm },
  { kind: "error", re: /^[ \t]*(?:npm ERR!|error TS\d+|fatal:)[^\n]*$/gm },
  // comandos de terminal (linha inteira)
  { kind: "command", re: /^[ \t]*(?:\$|PS [^>\n]*>|C:\\[^>\n]*>|>>>) [^\n]+$/gm },
  // comando no meio da linha ("rodei $ pnpm test"): "$ " + palavra de comando em minúscula + argumentos, até o fim da FRASE
  // (ponto seguido de espaço ou fim da linha). Antes ia até o fim da linha e engolia a frase seguinte, que nunca era traduzida.
  { kind: "command", re: /(?<![\w$])\$ [a-z][\w./-]*(?:[ \t]+\S[^\n]*?)?(?=\.(?:[ \t]|$)|$)/gm },
  // SQL (até o ponto e vírgula ou fim da linha)
  { kind: "sql", re: /\b(?:SELECT\s[^;\n]*?\sFROM|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|CREATE\s+(?:TABLE|INDEX|VIEW)|ALTER\s+TABLE|DROP\s+(?:TABLE|INDEX|VIEW))\b[^;\n]*?(?:;|(?=\.(?:[ \t]|$))|$)/gim },
  // caminhos
  { kind: "path", re: /\b[A-Za-z]:[\\/][^\s"'<>|*?`]*(?<![.,;:!?])/g },
  { kind: "path", re: /\\\\[\w.$-]+\\[^\s"'<>|*?`]*(?<![.,;:!?])/g },
  { kind: "path", re: /(?:^|(?<=[\s(["']))(?:\.{1,2}[\\/]|~[\\/]|\/)[\w.@%+~-]+(?:[\\/][\w.@%+~-]*)*/gm },
  { kind: "path", re: /\b[\w.-]+(?:[\\/][\w.@-]+)+\.\w{1,8}\b/g },
  { kind: "path", re: /\b[\w-]+\.(?:ts|tsx|js|jsx|mjs|cjs|json|yaml|yml|toml|md|py|rs|go|java|cs|cpp|c|h|sql|sh|ps1|bat|cmd|html|css|xml|lock|env|log|txt)\b/g },
  // expressões regulares literais
  { kind: "regex", re: /(?<![\w)\]/])\/(?![\s/*])(?:[^/\n\\]|\\.)+\/[dgimsuvy]{0,6}(?![\w/])/g },
  // flags e variáveis de ambiente
  { kind: "flag", re: /(?<![\w-])--?[A-Za-z][\w-]*(?:=\S+)?/g },
  { kind: "env", re: /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b|%[A-Za-z_]+%|\$\{?[A-Za-z_]\w*\}?/g },
  // identificadores: camelCase, PascalCase composto, snake_case, chamadas f()
  { kind: "identifier", re: /\b[a-z]+(?:[A-Z][a-z0-9]*)+\b|\b(?:[A-Z][a-z0-9]+){2,}\b|\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b|\b\w+(?:\.\w+)+\(\)|\b\w+\(\)/g },
];

type Adder = (kind: ProtectedKind, s: string) => string;

/** JSON e YAML em bloco precisam de verificação própria (estrutura), não só de expressão regular. */
function protectStructured(text: string, add: Adder): string {
  const lines = text.split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; ) {
    const line = lines[i] ?? "";
    if (/^\s*[{[]/.test(line)) {
      let end = -1;
      let buf = "";
      for (let j = i; j < Math.min(lines.length, i + 400); j++) {
        buf += (j > i ? "\n" : "") + (lines[j] ?? "");
        const t = buf.trim();
        if (/[}\]]$/.test(t)) {
          try {
            JSON.parse(t);
            end = j;
            break;
          } catch {
            // ainda não fechou
          }
        }
      }
      if (end >= 0) {
        out.push(add("json", buf));
        i = end + 1;
        continue;
      }
    }
    // YAML: 3 ou mais linhas seguidas "chave: valor" / "- item" (prosa com um só "Nota:" não entra)
    if (/^\s*(?:[\w.-]+:(?:\s|$)|- )/.test(line)) {
      let j = i;
      while (j < lines.length && /^\s*(?:[\w.-]+:(?:\s|$)|- |#)/.test(lines[j] ?? "")) j++;
      const block = lines.slice(i, j);
      const keyLines = block.filter((l) => /^\s*[\w.-]+:(?:\s|$)/.test(l)).length;
      if (block.length >= 3 && keyLines >= 2) {
        out.push(add("json", block.join("\n")));
        i = j;
        continue;
      }
    }
    out.push(line);
    i++;
  }
  return out.join("\n");
}

export function protectTechnical(input: string, extra: readonly ExtraRule[] = []): Protected {
  const spans: ProtectedSpan[] = [];
  const add: Adder = (kind, s) => {
    const id = spans.length;
    spans.push({ id, kind, text: s });
    return `${MARK_OPEN}${id}${MARK_CLOSE}`;
  };
  let text = String(input ?? "").replace(/\r\n/g, "\n");
  // texto que já traz ⟦ ou ⟧ por conta própria é protegido para não ser confundido com os nossos marcadores
  text = text.replace(/[\u27e6\u27e7]/g, (m) => add("identifier", m));
  for (const rule of FIRST) text = text.replace(rule.re, (m) => add(rule.kind, m));
  text = protectStructured(text, add);
  for (const rule of [...extra, ...REST]) text = text.replace(rule.re, (m) => add(rule.kind, m));
  return { text, spans };
}

/** Marcadores presentes no texto, na ordem em que aparecem. */
export function markersIn(text: string): number[] {
  return [...text.matchAll(MARK_RE)].map((m) => Number(m[1]));
}

/** Verdadeiro se cada marcador original aparece exatamente uma vez e não há marcador inventado. */
export function markersIntact(translated: string, spans: readonly ProtectedSpan[]): boolean {
  const found = markersIn(translated);
  if (found.length !== spans.length) return false;
  const seen = new Set(found);
  if (seen.size !== found.length) return false;
  return spans.every((s) => seen.has(s.id));
}

/** Recoloca os trechos originais. Marcador desconhecido fica como está (nunca vira texto inventado). */
export function restoreTechnical(text: string, spans: readonly ProtectedSpan[]): string {
  const byId = new Map(spans.map((s) => [s.id, s.text]));
  // Um trecho pode conter marcadores de camadas anteriores (JSON com código dentro): expande por recursão.
  // O texto já restaurado nunca é relido, então "⟦5⟧" digitado pelo usuário não vira outro trecho.
  const expand = (s: string, depth: number): string =>
    s.replace(MARK_RE, (m, n: string) => {
      const original = byId.get(Number(n));
      if (original === undefined) return m;
      return depth < 8 ? expand(original, depth + 1) : original;
    });
  return expand(text, 0);
}
