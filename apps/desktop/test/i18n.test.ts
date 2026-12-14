import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { APP_DIR } from "./helpers.js";

const RENDERER = join(APP_DIR, "renderer");
const read = (f: string) => readFileSync(join(RENDERER, f), "utf8");

interface I18n {
  LANGS: string[];
  register(lang: string, map: Record<string, string>): void;
  lookup(source: string, lang: string): string;
  lookupDynamic(text: string, lang: string): string | null;
  t(source: string, params?: Record<string, unknown>): string;
  detect(tags: unknown[]): string;
  setLang(lang: string, opts?: { persist: boolean }): boolean;
  getLang(): string;
  has(source: string): boolean;
  sources(): string[];
}
interface Locales {
  ORDER: string[];
  catalog: Record<string, Record<string, string>>;
  size: number;
}

/** Carrega locales.js e i18n.js do jeito que o navegador faz (script clássico), numa área isolada. */
function load(): { i18n: I18n; locales: Locales } {
  const sandbox: Record<string, unknown> = {};
  sandbox.self = sandbox;
  runInNewContext(read("locales.js"), sandbox);
  runInNewContext(read("locales-messages.js"), sandbox);
  runInNewContext(read("i18n.js"), sandbox);
  return { i18n: sandbox.CalixtoI18n as I18n, locales: sandbox.CalixtoLocales as Locales };
}

const norm = (s: string) => s.replace(/\s+/g, " ").trim();

/** Textos e atributos visíveis do HTML estático (sem scripts, comentários e sem o que não é linguagem). */
function staticStrings(): { text: string[]; attrs: string[] } {
  const html = read("index.html")
    .replace(/<script[\s\S]*?<\/script>/g, "")
    .replace(/<style[\s\S]*?<\/style>/g, "")
    .replace(/<!--[\s\S]*?-->/g, "");
  const text = new Set<string>();
  for (const m of html.matchAll(/>([^<>]+)</g)) {
    const t = norm(m[1]!);
    if (t.length >= 2 && /\p{L}/u.test(t)) text.add(t);
  }
  const attrs = new Set<string>();
  for (const m of html.matchAll(/\s(?:title|placeholder|aria-label)="([^"]+)"/g)) {
    if (/\p{L}/u.test(m[1]!)) attrs.add(norm(m[1]!));
  }
  return { text: [...text], attrs: [...attrs] };
}

describe("catálogo de idiomas da interface", () => {
  const { locales } = load();

  it("tem os 8 idiomas pedidos, com pt como origem", () => {
    expect(locales.ORDER).toEqual(["pt", "en", "es", "fr", "de", "ja", "zh", "it"]);
  });

  it("toda linha tem tradução em TODOS os 7 idiomas (nenhum buraco)", () => {
    const holes: string[] = [];
    for (const [src, row] of Object.entries(locales.catalog)) {
      for (const lang of locales.ORDER.slice(1)) if (!row[lang]) holes.push(`${lang}: ${src}`);
    }
    expect(holes).toEqual([]);
  });

  it("não há chave duplicada nem chave vazia", () => {
    expect(Object.keys(locales.catalog).length).toBe(locales.size);
    for (const k of Object.keys(locales.catalog)) expect(k.trim()).toBe(k);
  });

  it("traduções preservam marcadores {n} e símbolos do texto de origem", () => {
    for (const [src, row] of Object.entries(locales.catalog)) {
      const marks = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(",");
      for (const [lang, tr] of Object.entries(row)) {
        expect(marks(tr), `${lang}: ${src}`).toBe(marks(src));
        if (/^\+ /.test(src)) expect(tr.startsWith("+ "), `${lang}: ${src}`).toBe(true);
        expect(tr.trim(), `${lang}: ${src}`).toBe(tr);
      }
    }
  });

  it("nenhuma entrada é morta: toda chave aparece no HTML ou no app.js", () => {
    // o tradutor compara com espaços normalizados, então o teste também
    const html = read("index.html");
    const htmlN = html.replace(/\s+/g, " ");
    const js = read("app.js") + read("assistant.js") + read("assistant-keys.js"); // assistant*.js montam mensagens próprias com tr()
    const msgs = read("locales-messages.js");
    const fixedPart = (k: string): string =>
      k.split(/\{\w+\}/).map((s) => s.replace(/^[\s()·:—[]+|[\s()·:—\]]+$/g, "")).sort((a, b) => b.length - a.length)[0] ?? k;
    const dead = Object.keys(locales.catalog).filter((k) => {
      const needle = k.replace(/&/g, "&amp;");
      if (/\{\w+\}/.test(k)) { const f = fixedPart(k); return f.length >= 4 && !js.includes(f) && !htmlN.includes(f); }
      return !html.includes(k) && !htmlN.includes(k) && !htmlN.includes(needle) && !js.includes(k) && !msgs.includes(k);
    });
    expect(dead, `chaves sem uso: ${JSON.stringify(dead)}`).toEqual([]);
  });

  it("COBERTURA do HTML estático (medida): textos e atributos com tradução", () => {
    const { text, attrs } = staticStrings();
    // só conta linguagem humana: ignora marcas, nomes de fontes/temas, atalhos, caminhos e identificadores
    const brand =
      /^(Calixto( AI)?|Claude Code|Codex|Antigravity|OpenCode|PowerShell|Command Prompt \(cmd(\.exe)?\)|Segoe UI|Consolas|Cascadia Code|Arial|Lucida Console|Courier New|Skills|Aa|pt|F2|Ctrl|Delete|SKILL\.md|[~\w./-]+|.*(Dracula|Catppuccin|Tokyo Night|Gruvbox|Nord).*|abc 012.*|NODE_ENV=.*|https?:\/\/.*|-u bot\.py.*|0 terminais abertos|\W.*|.*Calixto|[&;<>$()^% ]+)$/;
    const human = (s: string) => /\p{L}{3}/u.test(s) && !brand.test(s);
    const { i18n: cov } = load();
    const covered = (s: string) => Object.hasOwn(locales.catalog, s) || cov.has(s);
    const t = text.filter(human);
    const a = attrs.filter(human);
    const tc = t.filter(covered).length;
    const ac = a.filter(covered).length;
    const pct = ((tc + ac) / (t.length + a.length)) * 100;
    process.stdout.write(`\n[cobertura estatica] textos ${tc}/${t.length}, atributos ${ac}/${a.length}, total ${pct.toFixed(1)}%\n`);
    expect(pct).toBeGreaterThan(50); // piso: impede regressão; o número real vai no relatório
  });
});

describe("motor de idioma (lógica pura)", () => {
  it("fallback: idioma escolhido → inglês → português de origem", () => {
    const { i18n } = load();
    expect(i18n.lookup("Configurações", "ja")).toBe("設定");
    expect(i18n.lookup("Configurações", "pt")).toBe("Configurações");
    // texto que não está no catálogo volta como está
    expect(i18n.lookup("Texto inexistente xyz", "es")).toBe("Texto inexistente xyz");
    // idioma novo com UMA tradução: o resto cai para o inglês
    i18n.register("ko", { Configurações: "설정" });
    expect(i18n.lookup("Configurações", "ko")).toBe("설정");
    expect(i18n.lookup("Aparência", "ko")).toBe("Appearance");
    // sem inglês e sem tradução: português de origem
    expect(i18n.lookup("Nada disso existe", "ko")).toBe("Nada disso existe");
  });

  it("idioma novo entra sem alterar a estrutura e é aceito por setLang", () => {
    const { i18n } = load();
    expect(i18n.setLang("ko", { persist: false })).toBe(false);
    i18n.register("ko", { Salvar: "저장" });
    expect(i18n.setLang("ko", { persist: false })).toBe(true);
    expect(i18n.getLang()).toBe("ko");
    expect(i18n.t("Salvar")).toBe("저장");
  });

  it("recusa código de idioma inválido e o próprio idioma de origem", () => {
    const { i18n } = load();
    for (const bad of ["", "PT", "português", "x", "../etc"]) expect(() => i18n.register(bad, { a: "b" })).toThrow();
    expect(() => i18n.register("pt", { a: "b" })).toThrow();
    expect(() => i18n.register("ko", null as never)).toThrow();
  });

  it("t() troca de idioma, aceita {parâmetros} e mantém o marcador desconhecido", () => {
    const { i18n } = load();
    i18n.register("en", { "{n} agentes ligados": "{n} agents connected" });
    expect(i18n.t("{n} agentes ligados", { n: 3 })).toBe("3 agentes ligados"); // pt por padrão
    i18n.setLang("en", { persist: false });
    expect(i18n.t("{n} agentes ligados", { n: 3 })).toBe("3 agents connected");
    expect(i18n.t("{n} agentes ligados", {})).toBe("{n} agents connected");
    expect(i18n.t("Salvar")).toBe("Save");
  });

  it("setLang recusa idioma desconhecido e não muda o atual", () => {
    const { i18n } = load();
    i18n.setLang("de", { persist: false });
    expect(i18n.setLang("klingon", { persist: false })).toBe(false);
    expect(i18n.getLang()).toBe("de");
  });

  it("detecta o idioma inicial pela lista do sistema e cai em inglês", () => {
    const { i18n } = load();
    expect(i18n.detect(["pt-BR", "en-US"])).toBe("pt");
    expect(i18n.detect(["fr-CA"])).toBe("fr");
    expect(i18n.detect(["zh-Hans-CN"])).toBe("zh");
    expect(i18n.detect(["ko-KR", "ja-JP"])).toBe("ja");
    expect(i18n.detect(["ko-KR", 5, null])).toBe("en");
    expect(i18n.detect([])).toBe("en");
    expect(i18n.detect("pt" as never)).toBe("en");
  });

  it("os 8 idiomas pedidos estão disponíveis", () => {
    const { i18n } = load();
    expect(i18n.LANGS).toEqual(["pt", "en", "es", "fr", "de", "ja", "zh", "it"]);
    for (const l of i18n.LANGS) expect(i18n.setLang(l, { persist: false }), l).toBe(true);
  });
});

describe("padrões com variáveis (mensagens montadas pelo app)", () => {
  const { i18n } = load();

  it("casa o texto já montado e encaixa o valor na tradução, sem traduzir o valor", () => {
    expect(i18n.lookupDynamic("erro ao criar terminal (LIMIT_EXCEEDED)", "en")).toBe("error creating terminal (LIMIT_EXCEEDED)");
    expect(i18n.lookupDynamic("erro ao criar terminal (LIMIT_EXCEEDED)", "ja")).toBe("ターミナルの作成に失敗 (LIMIT_EXCEEDED)");
    expect(i18n.lookupDynamic("Terminal ab12cd34 encerrou com erro (código 137)", "es")).toBe("El terminal ab12cd34 terminó con un error (código 137)");
    expect(i18n.lookupDynamic("Tarefa concluída: Corrigir o login", "fr")).toBe("Tâche terminée : Corrigir o login");
  });

  it("o padrão mais específico vence o genérico ('erro ao salvar (X)' não vira 'erro (X)')", () => {
    expect(i18n.lookupDynamic("erro ao salvar (VALIDATION)", "en")).toBe("error saving (VALIDATION)");
    expect(i18n.lookupDynamic("erro (INTERNAL)", "en")).toBe("error (INTERNAL)");
  });

  it("valor com parênteses, pontos, barras e caracteres de regex passa intacto", () => {
    const v = "C:\proj\a (1).ts: [x] $1 .*";
    expect(i18n.lookupDynamic(`Pasta do projeto: ${v}`, "de")).toBe(`Projektordner: ${v}`);
  });

  it("texto que não casa com nenhum padrão devolve null (e português não é alterado)", () => {
    expect(i18n.lookupDynamic("uma frase qualquer do usuário", "en")).toBeNull();
    expect(i18n.lookupDynamic("erro ao salvar (X)", "pt")).toBeNull();
    expect(i18n.lookupDynamic("", "en")).toBeNull();
  });

  it("padrão sem texto fixo suficiente nunca casa com qualquer coisa", () => {
    i18n.register("en", { "{a}{b}": "x" });
    expect(i18n.lookupDynamic("qualquer texto", "en")).toBeNull();
  });

  it("toda mensagem do arquivo tem os mesmos {nomes} em todos os idiomas e nenhum buraco", () => {
    const { locales } = load();
    const names = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(",");
    const msgs = read("locales-messages.js");
    // a chave no arquivo pode ter aspas escapadas (\"): desfaz o escape para achar a linha do catálogo
    const keys = [...msgs.matchAll(/^\s+\["((?:[^"\\]|\\.)*)"/gm)].map((m) => m[1]!.replace(/\\"/g, '"'));
    expect(keys.length).toBeGreaterThan(90);
    for (const k of keys) {
      const row = locales.catalog[k]!;
      expect(row, k).toBeDefined();
      for (const lang of locales.ORDER.slice(1)) {
        expect(row[lang], `${lang}: ${k}`).toBeTruthy();
        expect(names(row[lang]!), `${lang}: ${k}`).toBe(names(k));
      }
    }
  });

  it("COBERTURA de mensagens dinâmicas (medida): quantas chamadas de setStatus/showToast do app têm tradução", () => {
    const js = read("app.js");
    const re = (call: string) => new RegExp(call + "\\(\\s*(?:\"((?:[^\"\\\\]|\\\\.)*)\"|`((?:[^`\\\\]|\\\\.)*)`)", "g");
    const pt = /[áàâãéêíóôõúç]|\b(não|erro|você|criar|abrir|salvar|selecione|nenhum|falha|antes|clique|projeto|conexão|nó|agente|terminal)\b/i;
    const found = new Set<string>();
    for (const call of ["setStatus", "showToast"]) {
      for (const m of js.matchAll(re(call))) {
        const raw = m[1] ?? m[2] ?? "";
        if (!/\p{L}{3}/u.test(raw)) continue; // qualquer texto com letras: sem filtro por idioma (o filtro antigo escondia "salvo", "desconectado"...)
        // monta uma amostra de texto como o app a mostraria: cada ${...} vira um valor qualquer
        let sample = raw.replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, "VALOR");
        // texto montado por concatenação ("erro ao salvar (" + codigo + ")"): reconstitui o que aparece na tela
        if (sample.endsWith("(")) sample += "VALOR)";
        else if (sample.endsWith(": ")) sample += "VALOR";
        found.add(sample);
      }
    }
    // dois textos são montados com expressões que a medição não enxerga: conferidos explicitamente com o texto real da tela
    for (const [shown, en] of [
      ["agente Revisor criado", "agent Revisor created"],
      ["terminal Build criado", "terminal Build created"],
      ["Terminal reiniciado", "Terminal restarted"],
      ["Terminal reiniciado (pnpm dev)", "Terminal restarted (pnpm dev)"],
    ] as const) {
      expect(i18n.lookupDynamic(shown, "en") ?? i18n.lookup(shown, "en"), shown).toBe(en);
    }
    // só valores, sem texto fixo (`${a}${b}`, `${rotulo}: ${valor}`): nada a traduzir
    const unmeasurable = (s: string) => s === "VALOR VALOR criado" || s.startsWith("Terminal reiniciado${") || s.replace(/VALOR/g, "").replace(/[:\s]/g, "") === "";
    const missing = [...found].filter((s) => !unmeasurable(s) && i18n.lookupDynamic(s.trim(), "en") === null && !i18n.has(s.trim()));
    process.stdout.write(`\n[cobertura dinamica] ${found.size - missing.length}/${found.size} mensagens de setStatus/showToast\n`);
    if (missing.length) process.stdout.write(`[sem traducao]\n${missing.map((m) => "  - " + m).join("\n")}\n`);
    expect(missing).toEqual([]);
  });

  it("terminologia de japonês e chinês: termos revisados não voltam (agente, token, arranjo, responsabilidade, texto-fonte)", () => {
    const { locales } = load();
    const col = (lang: string) => (k: string) => locales.catalog[k]?.[lang] ?? "";
    const ja = col("ja"), zh = col("zh");
    const keys = Object.keys(locales.catalog);
    const bad: string[] = [];
    for (const k of keys) {
      // chinês: "agente" é 智能体 (代理 lê-se como "proxy"); token de modelo é Token (令牌 = token de autenticação)
      if (/代理|令牌/.test(zh(k))) bad.push("zh: " + k);
      // japonês: "arranjo" = レイアウト (配置 é ambíguo); "responsabilidade" = 担当 (責任 = culpa/dever moral)
      if (/arranjo/i.test(k) && ja(k).includes("配置")) bad.push("ja arranjo: " + k);
      if (/responsabilidade/i.test(k) && ja(k).includes("責任")) bad.push("ja responsabilidade: " + k);
    }
    expect(bad).toEqual([]);
    // e os termos novos estão realmente em uso
    expect(zh("Agente")).toBe("智能体");
    expect(ja("Arranjos")).toBe("レイアウト");
    expect(ja("+ Nova Responsabilidade")).toContain("担当");
    expect(zh("Otimizar tokens")).toBe("优化 Token");
    expect(ja("Original (sem tradução)")).toContain("原文");
  });
});
