import { describe, expect, it } from "vitest";
import { detectLanguage, markersIntact, markersIn, protectTechnical, restoreTechnical, langOfLocale } from "../src/index.ts";

const SAMPLES: Record<string, string> = {
  pt: "Por favor, corrija o erro de login e não altere o banco de dados antes de me avisar.",
  en: "Please fix the login error and do not change the database before you tell me about it.",
  es: "Por favor, corrige el error de inicio de sesión y no cambies la base de datos antes de avisarme.",
  fr: "Veuillez corriger l'erreur de connexion et ne pas modifier la base de données avant de me prévenir.",
  de: "Bitte behebe den Anmeldefehler und ändere die Datenbank nicht, bevor du mich informierst.",
  it: "Per favore correggi l'errore di accesso e non modificare il database prima di avvisarmi.",
  ja: "ログインのエラーを修正してください。私に知らせる前にデータベースを変更しないでください。",
  zh: "请修复登录错误，并且在通知我之前不要修改数据库。",
};

describe("detecção de idioma", () => {
  for (const [lang, text] of Object.entries(SAMPLES)) {
    it(`reconhece ${lang}`, () => {
      const d = detectLanguage(text);
      expect(d.lang).toBe(lang);
      expect(d.confidence).toBeGreaterThan(0.5);
    });
  }

  it("ignora código, caminhos e URLs ao decidir o idioma", () => {
    const t = "Corrija o bug em `src/app.ts` e veja https://example.com/docs/guide?x=1 antes de continuar, por favor.";
    expect(detectLanguage(t).lang).toBe("pt");
    const code = "Fix the bug in C:\\Users\\kaues\\proj\\a.ts because the função handler quebra no build, please check it.";
    expect(detectLanguage(code).lang).not.toBe("und");
  });

  it("texto curto ou sem palavras vira 'und' em vez de chutar", () => {
    for (const t of ["", "ok", "12345", "```x```", "a"]) expect(detectLanguage(t).lang).toBe("und");
  });

  it("texto ambíguo entre pt e es não passa de confiança média", () => {
    const d = detectLanguage("a de que e o");
    expect(d.confidence).toBeLessThan(0.7);
  });

  it("langOfLocale entende locales e rejeita lixo", () => {
    expect(langOfLocale("pt-BR")).toBe("pt");
    expect(langOfLocale("ZH_cn")).toBe("zh");
    expect(langOfLocale("ko-KR")).toBeNull();
    expect(langOfLocale(42)).toBeNull();
  });
});

const TECH = [
  "```ts\nconst userName = getUser(id);\nconsole.log(userName);\n```",
  "rode `pnpm -r test` e abra C:\\Users\\kaues\\source\\repos\\app\\src\\main.ts",
  "veja https://github.com/org/repo/issues/12 e ./scripts/build.mjs e ../x/y.json",
  '{\n  "name": "x",\n  "items": [1, 2, 3]\n}',
  "$ git status --short\nPS C:\\proj> npm run build",
  "SELECT id, name FROM users WHERE id = 3;",
  "TypeError: Cannot read properties of undefined (reading 'id')\n    at handler (C:\\proj\\src\\a.ts:10:5)\n    at run (node:internal/x:1:1)",
  "use a flag --max-old-space-size=4096 e a variável API_BASE_URL, a função fetchUserData() e a classe AgentRuntimeManager",
  "regex /^\\d{3}-\\d{4}$/gi para validar",
  "porta: 8080\nhost: localhost\nmodo: dev",
];

describe("proteção de elementos técnicos", () => {
  it("restaurar o texto protegido devolve o original byte a byte", () => {
    for (const t of TECH) {
      const p = protectTechnical(t);
      expect(restoreTechnical(p.text, p.spans), t).toBe(t);
    }
  });

  it("o texto protegido não deixa o conteúdo técnico à vista", () => {
    const cases: Array<[string, string[]]> = [
      [TECH[0]!, ["getUser", "console.log"]],
      [TECH[1]!, ["pnpm", "main.ts", "C:\\Users"]],
      [TECH[2]!, ["github.com", "build.mjs", "y.json"]],
      [TECH[3]!, ['"name"', "items"]],
      [TECH[4]!, ["git status", "npm run"]],
      [TECH[5]!, ["SELECT", "FROM users"]],
      [TECH[6]!, ["TypeError", "handler", "a.ts:10"]],
      [TECH[7]!, ["--max-old", "API_BASE_URL", "fetchUserData", "AgentRuntimeManager"]],
      [TECH[9]!, ["localhost", "8080"]],
    ];
    for (const [text, hidden] of cases) {
      const p = protectTechnical(text);
      for (const h of hidden) expect(p.text, `${h} vazou em: ${p.text}`).not.toContain(h);
    }
  });

  it("REGRESSÃO (achado com o modelo real): comando no meio da linha termina na frase e NÃO engole a seguinte", () => {
    const t = "Por favor, corrija o erro e rode $ pnpm -r test. Nunca altere o banco de dados de produção. Veja o arquivo.";
    const p = protectTechnical(t);
    expect(p.text).toContain("Nunca altere o banco de dados de produção.");
    expect(p.text).toContain("Veja o arquivo.");
    expect(p.text).not.toContain("pnpm");
    expect(restoreTechnical(p.text, p.spans)).toBe(t);
    // comando no fim do texto, sem ponto: continua protegido por inteiro
    const q = protectTechnical("rode $ pnpm -r test --filter app");
    expect(q.text).not.toContain("filter");
  });

  it("REGRESSÃO (ponto duplicado visto com o modelo real): pontuação final da frase fica fora de URL e caminho", () => {
    const t = "Veja https://example.com/docs?x=1. Depois abra C:\\proj\\app\\main.ts. Por fim leia (https://a.com/b).";
    const p = protectTechnical(t);
    const urlSpan = p.spans.find((s) => s.kind === "url")!;
    expect(urlSpan.text).toBe("https://example.com/docs?x=1");
    expect(p.spans.find((s) => s.text.startsWith("C:\\proj"))!.text).toBe("C:\\proj\\app\\main.ts");
    expect(p.spans.some((s) => s.text === "https://a.com/b")).toBe(true);
    expect(restoreTechnical(p.text, p.spans)).toBe(t);
  });

  it("SQL no meio da frase também termina no fim da frase", () => {
    const t = "Nunca rode DELETE FROM users WHERE id = 3. Depois explique o resultado ao time.";
    const p = protectTechnical(t);
    expect(p.text).toContain("Depois explique o resultado ao time.");
    expect(p.text).not.toContain("DELETE");
    expect(restoreTechnical(p.text, p.spans)).toBe(t);
  });

  it("a prosa fica à vista para ser traduzida", () => {
    const p = protectTechnical("Por favor, abra o arquivo `a.ts` e explique o resultado.");
    expect(p.text).toContain("Por favor");
    expect(p.text).toContain("explique o resultado");
    expect(p.text).not.toContain("a.ts");
  });

  it("segredos e e-mails são mascarados (nunca chegariam a um provedor)", () => {
    const t = "use a chave sk-abcdefghijklmnopqrstuvwxyz123456 e o token ghp_abcdefghijklmnopqrstuvwxyz0123456789 e escreva para kaue@example.com. senha=hunter2hunter2";
    const p = protectTechnical(t);
    for (const s of ["sk-abcdef", "ghp_abcdef", "kaue@example.com", "hunter2"]) expect(p.text).not.toContain(s);
    expect(p.spans.some((s) => s.kind === "secret")).toBe(true);
    expect(p.spans.some((s) => s.kind === "email")).toBe(true);
    expect(restoreTechnical(p.text, p.spans)).toBe(t);
  });

  it("detecta marcador perdido, duplicado ou inventado", () => {
    const p = protectTechnical("abra `a.ts` e `b.ts` agora");
    expect(p.spans.length).toBe(2);
    const ok = p.text;
    expect(markersIntact(ok, p.spans)).toBe(true);
    expect(markersIntact(ok.replace(/⟦0⟧/, ""), p.spans)).toBe(false); // perdido
    expect(markersIntact(ok + " ⟦0⟧", p.spans)).toBe(false); // duplicado
    expect(markersIntact(ok + " ⟦9⟧", p.spans)).toBe(false); // inventado
    expect(markersIn(ok)).toEqual([0, 1]);
  });

  it("texto do usuário que já contém ⟦n⟧ não é confundido com marcador", () => {
    const t = "o símbolo ⟦5⟧ aparece no texto original";
    const p = protectTechnical(t);
    expect(restoreTechnical(p.text, p.spans)).toBe(t);
  });

  it("restaurar ignora marcador desconhecido sem inventar texto", () => {
    expect(restoreTechnical("a ⟦77⟧ b", [])).toBe("a ⟦77⟧ b");
  });

  it("CRLF vira LF só no texto protegido, o restante fica igual", () => {
    const p = protectTechnical("linha um\r\nlinha dois");
    expect(p.text).toBe("linha um\nlinha dois");
  });
});
