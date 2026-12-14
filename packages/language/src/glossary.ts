import type { ExtraRule } from "./protect.ts";

/** Termos que o Calixto AI mantém exatamente como estão em qualquer idioma. */
export const DEFAULT_GLOSSARY_TERMS: readonly string[] = [
  "Calixto AI", "Calixto", "Agent Orchestrator", "Execution Manager", "Agent Runtime",
  "MCP", "RAG", "Worker", "Workspace", "Backend", "Frontend", "Pipeline", "API", "CLI", "SDK",
  "Claude Code", "Codex", "OpenCode", "LM Studio", "Antigravity",
];

const MAX_TERMS = 500;
const MAX_TERM_LENGTH = 100;

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export interface GlossaryCheck {
  readonly ok: boolean;
  /** Termos que existiam no original e não aparecem na mesma quantidade no resultado. */
  readonly missing: readonly string[];
}

export class Glossary {
  private readonly terms = new Set<string>();

  constructor(initial: readonly string[] = DEFAULT_GLOSSARY_TERMS) {
    for (const t of initial) this.tryAdd(t);
  }

  /** Adiciona um termo do projeto. Devolve false se for inválido (vazio, longo, com controle ou lotado). */
  add(term: string): boolean {
    return this.tryAdd(term);
  }

  private tryAdd(term: unknown): boolean {
    if (typeof term !== "string") return false;
    const t = term.trim();
    if (t.length === 0 || t.length > MAX_TERM_LENGTH || /[\u0000-\u001f\u007f]/.test(t)) return false;
    if (!this.terms.has(t) && this.terms.size >= MAX_TERMS) return false;
    this.terms.add(t);
    return true;
  }

  remove(term: string): void {
    this.terms.delete(term);
  }

  list(): string[] {
    return [...this.terms].sort((a, b) => a.localeCompare(b));
  }

  private regexFor(term: string): RegExp {
    return new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRe(term)}(?![\\p{L}\\p{N}_])`, "gu");
  }

  /** Regras de proteção (mais longo primeiro, para "Agent Runtime" ganhar de "Agent"). Diferencia maiúsculas. */
  protectRules(): ExtraRule[] {
    return [...this.terms]
      .sort((a, b) => b.length - a.length)
      .map((t) => ({ kind: "glossary" as const, re: this.regexFor(t) }));
  }

  /** Confere se cada termo do original continua na mesma quantidade no texto final. */
  validate(original: string, result: string): GlossaryCheck {
    const missing: string[] = [];
    for (const term of this.terms) {
      const before = original.match(this.regexFor(term))?.length ?? 0;
      if (before === 0) continue;
      const after = result.match(this.regexFor(term))?.length ?? 0;
      if (after < before) missing.push(term);
    }
    return { ok: missing.length === 0, missing: missing.sort() };
  }
}
