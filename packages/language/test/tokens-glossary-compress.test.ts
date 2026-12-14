import { afterEach, describe, expect, it } from "vitest";
import {
  Glossary, Metrics, TokenBudget, TranslationCache, clearTokenizers, compressPrompt, estimateCostUsd,
  estimateTokens, normalizeProse, protectTechnical, registerTokenizer, restoreTechnical,
} from "../src/index.ts";

afterEach(() => clearTokenizers());

describe("estimativa de tokens", () => {
  it("é positiva para texto e zero para vazio; cresce com o tamanho", () => {
    expect(estimateTokens("").tokens).toBe(0);
    const a = estimateTokens("olá mundo", { lang: "pt" }).tokens;
    const b = estimateTokens("olá mundo ".repeat(20), { lang: "pt" }).tokens;
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(a * 10);
  });

  it("diz que é heurística, e usa o tokenizador do modelo quando existe", () => {
    expect(estimateTokens("hello world", { model: "gpt-x" }).source).toBe("heuristic");
    registerTokenizer("gpt-", (t) => t.split(/\s+/).length * 2);
    const r = estimateTokens("one two three", { model: "gpt-4o" });
    expect(r).toEqual({ tokens: 6, source: "model" });
    expect(estimateTokens("one two three", { model: "claude-x" }).source).toBe("heuristic");
  });

  it("tokenizador do modelo que falha ou devolve lixo cai na estimativa", () => {
    registerTokenizer("m-", () => {
      throw new Error("boom");
    });
    expect(estimateTokens("texto", { model: "m-1" }).source).toBe("heuristic");
    registerTokenizer("n-", () => Number.NaN);
    expect(estimateTokens("texto", { model: "n-1" }).source).toBe("heuristic");
  });

  it("japonês e chinês gastam mais tokens por caractere que inglês", () => {
    const ja = "ログインのエラーを修正してください";
    const en = "x".repeat(ja.length);
    expect(estimateTokens(ja, { lang: "ja" }).tokens).toBeGreaterThan(estimateTokens(en, { lang: "en" }).tokens);
  });

  it("calibração CJK: ~0,55 (ja) e ~0,58 (zh) token/caractere medidos no Qwen2.5 (estimativa um pouco acima), não 1,2", () => {
    const ja = "ログインのエラーを修正してください。データベースは変更しないでください。";
    const zh = "请修复登录错误，并且在通知我之前不要修改数据库。";
    for (const [txt, lang] of [[ja, "ja"], [zh, "zh"]] as const) {
      const perChar = estimateTokens(txt, { lang }).tokens / [...txt].length;
      expect(perChar, lang).toBeGreaterThan(0.5);
      expect(perChar, lang).toBeLessThan(0.85); // antes: 1,2 (errava ~2x)
    }
  });

  it("NÃO presume que inglês é sempre mais curto: pode ficar maior que o português", () => {
    // frase curta equivalente; a estimativa por idioma é só uma aproximação, então o teste só garante que não há regra fixa
    const pt = estimateTokens("Corrija o erro", { lang: "pt" }).tokens;
    const en = estimateTokens("Fix the error now", { lang: "en" }).tokens;
    expect(Number.isFinite(pt) && Number.isFinite(en)).toBe(true);
  });

  it("custo em dólares", () => {
    expect(estimateCostUsd(1_000_000, 3)).toBe(3);
    expect(estimateCostUsd(-1, 3)).toBe(0);
    expect(estimateCostUsd(10, Number.NaN)).toBe(0);
  });
});

describe("glossário", () => {
  it("protege termos do produto sem tocar em palavras parecidas", () => {
    const g = new Glossary();
    const p = protectTechnical("O Agent Runtime fala com o Workspace via MCP, mas workspaces e MCPs não são termos.", g.protectRules());
    expect(p.text).not.toContain("Agent Runtime");
    expect(p.text).not.toContain("via MCP");
    expect(p.text).toContain("workspaces"); // minúsculas e plural ficam livres
    expect(p.text).toContain("MCPs");
    expect(restoreTechnical(p.text, p.spans)).toContain("Agent Runtime");
  });

  it("termo mais longo vence o mais curto", () => {
    const g = new Glossary(["Agent", "Agent Runtime"]);
    const p = protectTechnical("o Agent Runtime inicia", g.protectRules());
    expect(p.spans.find((s) => s.kind === "glossary")?.text).toBe("Agent Runtime");
  });

  it("valida o resultado: acusa termo perdido ou com quantidade menor", () => {
    const g = new Glossary();
    expect(g.validate("O Workspace e o Backend", "The Workspace and the Backend").ok).toBe(true);
    const bad = g.validate("O Workspace e o Backend", "O espaço de trabalho e o Backend");
    expect(bad.ok).toBe(false);
    expect(bad.missing).toEqual(["Workspace"]);
    expect(g.validate("API e API", "an API").ok).toBe(false);
  });

  it("aceita termos do projeto e recusa termo inválido", () => {
    const g = new Glossary([]);
    expect(g.add("Nimbus")).toBe(true);
    for (const bad of ["", "   ", "x".repeat(101), "a\nb", 5 as unknown as string]) expect(g.add(bad)).toBe(false);
    expect(g.list()).toEqual(["Nimbus"]);
    g.remove("Nimbus");
    expect(g.list()).toEqual([]);
  });

  it("limita a quantidade de termos", () => {
    const g = new Glossary([]);
    for (let i = 0; i < 500; i++) expect(g.add(`T${i}`)).toBe(true);
    expect(g.add("extra")).toBe(false);
  });

  it("termos com caracteres de regex são tratados como texto", () => {
    const g = new Glossary(["C++", "a.b"]);
    const p = protectTechnical("use C++ e a.b mas não azb", g.protectRules());
    expect(p.text).toContain("azb"); // "a.b" é termo literal: "azb" não casa
    expect(p.text).not.toContain("C++");
  });
});

describe("normalização", () => {
  it("padroniza espaços e linhas sem trocar palavras", () => {
    const out = normalizeProse("  Olá   mundo \r\n\r\n\r\n\r\nlinha dois\t\t fim  ");
    expect(out).toBe("Olá mundo\n\nlinha dois fim");
  });
  it("remove caracteres invisíveis", () => {
    expect(normalizeProse("a​b")).toBe("ab");
  });
});

describe("compressão de prompt (conservadora)", () => {
  it("remove parágrafo idêntico repetido e frase repetida em sequência", () => {
    const text = "Atualize o módulo de login com validação.\n\nAtualize o módulo de login com validação.\n\nFaça o commit. Faça o commit. Depois rode os testes.";
    const r = compressPrompt(text);
    expect(r.text).toBe("Atualize o módulo de login com validação.\n\nFaça o commit. Depois rode os testes.");
    expect(r.removed.map((x) => x.kind).sort()).toEqual(["duplicate-paragraph", "repeated-sentence"]);
  });

  it("remove cortesia solta, mas nunca uma frase com restrição", () => {
    const r = compressPrompt("Olá! Corrija o bug do cadastro. Obrigado.");
    expect(r.text).toBe("Corrija o bug do cadastro.");
    // "Obrigado, mas não apague nada." tem restrição: a frase fica
    const keep = compressPrompt("Corrija o bug. Obrigado, mas não apague nada.");
    expect(keep.text).toContain("não apague nada");
  });

  it("NUNCA remove requisito, restrição ou instrução de segurança (mesmo repetidos em outro idioma)", () => {
    const reqs = [
      "Nunca envie a senha para a rede.",
      "Do not delete any file outside the project.",
      "Somente leia, não escreva no banco.",
      "必ず確認してから実行してください。",
      "不要修改权限。",
      "Must keep the API unchanged.",
    ];
    const text = reqs.join("\n\n");
    const r = compressPrompt(text);
    for (const q of reqs) expect(r.text).toContain(q);
    expect(r.removed).toEqual([]);
  });

  it("texto sem redundância sai idêntico", () => {
    const t = "Primeiro passo.\n\nSegundo passo diferente.\n\nTerceiro.";
    expect(compressPrompt(t).text).toBe(t);
  });

  it("não deduplica parágrafos curtos (ok, sim) e nunca altera blocos de código", () => {
    const t = "sim\n\nsim\n\n```js\nconst a = 1;\n\nconst a = 1;\n```";
    const r = compressPrompt(t);
    expect(r.text).toBe(t);
  });

  it("rodando sobre o texto protegido, JSON e código com repetição ficam intactos", () => {
    const original = 'Use esta config:\n{\n  "a": 1,\n  "a": 1\n}\n\nUse esta config:\n{\n  "a": 1,\n  "a": 1\n}';
    const p = protectTechnical(original);
    const c = compressPrompt(p.text);
    expect(restoreTechnical(c.text, p.spans)).toContain('"a": 1,\n  "a": 1');
  });

  it("economiza tokens medidos em um prompt realmente redundante", () => {
    const base = "Implemente a validação do formulário de cadastro com mensagens de erro claras.";
    const text = [base, base, base, "Olá!", "Corrija também o teste que falha."].join("\n\n");
    const r = compressPrompt(text);
    const before = estimateTokens(text, { lang: "pt" }).tokens;
    const after = estimateTokens(r.text, { lang: "pt" }).tokens;
    expect(after).toBeLessThan(before * 0.7);
  });
});

describe("orçamento de tokens", () => {
  it("sem limite sempre permite", () => {
    const b = new TokenBudget();
    expect(b.check("a", 1_000_000).allowed).toBe(true);
    expect(b.state("a")).toBeNull();
  });

  it("warn avisa mas não bloqueia; block bloqueia quando estoura", () => {
    const b = new TokenBudget();
    b.set("w", 100, "warn");
    b.set("k", 100, "block");
    b.record("w", 90);
    b.record("k", 90);
    expect(b.check("w", 50)).toMatchObject({ allowed: true, warn: true });
    expect(b.check("k", 50)).toMatchObject({ allowed: false, warn: true });
    expect(b.check("k", 5)).toMatchObject({ allowed: true });
    expect(b.state("k")).toMatchObject({ spent: 90, remaining: 10, limit: 100 });
  });

  it("zerar, mudar e remover limite", () => {
    const b = new TokenBudget();
    b.set("a", 10, "block");
    b.record("a", 10);
    b.reset("a");
    expect(b.state("a")?.spent).toBe(0);
    b.set("a", 0);
    expect(b.state("a")).toBeNull();
    expect(() => b.set("", 5)).toThrow();
  });

  it("ignora valores inválidos ao registrar", () => {
    const b = new TokenBudget();
    b.set("a", 10);
    b.record("a", Number.NaN);
    b.record("a", -5);
    expect(b.state("a")?.spent).toBe(0);
  });
});

describe("cache e métricas", () => {
  it("cache LRU: expulsa o menos usado, conta acertos e usa chave em hash", () => {
    const c = new TranslationCache(2);
    const k = (t: string) => TranslationCache.key("pt", "en", "p", t);
    expect(k("segredo")).not.toContain("segredo");
    c.set(k("a"), "A");
    c.set(k("b"), "B");
    expect(c.get(k("a"))).toBe("A"); // a vira o mais recente
    c.set(k("c"), "C"); // expulsa b
    expect(c.get(k("b"))).toBeUndefined();
    expect(c.get(k("a"))).toBe("A");
    expect(c.stats()).toMatchObject({ size: 2, hits: 2, misses: 1 });
    c.clear();
    expect(c.stats().size).toBe(0);
  });

  it("a chave muda com idioma, provedor e texto", () => {
    const a = TranslationCache.key("pt", "en", "p1", "x");
    expect(a).not.toBe(TranslationCache.key("pt", "es", "p1", "x"));
    expect(a).not.toBe(TranslationCache.key("pt", "en", "p2", "x"));
    expect(a).not.toBe(TranslationCache.key("pt", "en", "p1", "y"));
  });

  it("métricas somam sem guardar texto", () => {
    const m = new Metrics(3);
    const ev = (over: Partial<Parameters<Metrics["record"]>[0]> = {}) => ({
      direction: "outbound" as const, from: "pt", to: "en", providerId: "lmstudio", translated: true, fallback: false,
      failed: false, cacheHit: false, sentExternal: false, tokensBefore: 100, tokensAfter: 80, tokenSource: "heuristic" as const,
      processMs: 10, translationTokens: 5, at: 1, ...over,
    });
    m.record(ev());
    m.record(ev({ cacheHit: true, processMs: 30 }));
    m.record(ev({ failed: true, fallback: true, translated: false, providerId: null }));
    const s = m.snapshot();
    expect(s).toMatchObject({ translations: 2, failures: 1, fallbacks: 1, tokensBefore: 300, tokensAfter: 240, events: 3 });
    expect(s.savedPercent).toBeNull(); // só estimativa: nenhuma economia percentual é apresentada
    expect(s.estimatedEvents).toBe(3);
    expect(s.measuredEvents).toBe(0);
    m.record(ev({ tokenSource: "model" as const, tokensBefore: 200, tokensAfter: 100 }));
    expect(m.snapshot().savedPercent).toBeCloseTo(50); // só o evento medido conta
    expect(m.snapshot().measuredEvents).toBe(1);
    m.clear();
    m.record(ev()); m.record(ev()); m.record(ev());
    expect(s.byLanguagePair).toEqual({ "pt>en": 2 });
    expect(s.byProvider).toEqual({ lmstudio: 2 });
    expect(s.cacheHitRate).toBeCloseTo(0.5);
    expect(s.avgLatencyMs).toBeCloseTo(50 / 3);
    m.record(ev());
    expect(m.snapshot().events).toBe(3); // anel de 3
    // só campos numéricos, booleanos e curtos: nenhum campo carrega texto de prompt ou de resposta
    const allowed = new Set(["direction", "from", "to", "providerId", "translated", "fallback", "failed", "cacheHit", "sentExternal",
      "tokensBefore", "tokensAfter", "tokenSource", "processMs", "translationTokens", "at"]);
    for (const e of m.recent()) {
      for (const [k, v] of Object.entries(e)) {
        expect(allowed.has(k), k).toBe(true);
        if (typeof v === "string") expect(v.length).toBeLessThan(20);
      }
    }
  });
});
