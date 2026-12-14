import { describe, expect, it } from "vitest";
import { DEFAULT_LANGUAGE_SETTINGS as D, agentLangFor, detectInitialLang, sanitizeLanguageSettings as san } from "../src/index.ts";

describe("configurações do Language Engine", () => {
  it("o padrão não muda o comportamento atual: tradução e otimização desligadas, sem provedor", () => {
    expect(D).toMatchObject({ enabled: false, optimize: false, provider: { kind: "none", allowExternal: false } });
    expect(san(undefined)).toEqual(D);
    expect(san(null)).toEqual(D);
    expect(san("lixo")).toEqual(D);
    expect(san([1, 2])).toEqual(D);
  });

  it("mantém três idiomas independentes (interface, usuário, agente)", () => {
    const s = san({ interfaceLang: "ja", userLang: "pt", defaultAgentLang: "en", agentLangs: { "Claude Code": "en", Revisor: "es", Shell: "original" } });
    expect(s.interfaceLang).toBe("ja");
    expect(s.userLang).toBe("pt");
    expect(s.defaultAgentLang).toBe("en");
    expect(s.agentLangs).toEqual({ "Claude Code": "en", Revisor: "es", Shell: "original" });
  });

  it("valor inválido volta ao anterior, campo a campo, sem derrubar o resto", () => {
    const s = san({ enabled: "sim", userLang: "ko", interfaceLang: 5, optimize: true, defaultAgentLang: "xx", usdPerMillion: -3 });
    expect(s).toMatchObject({ enabled: false, userLang: "pt", interfaceLang: "pt", optimize: true, defaultAgentLang: "en", usdPerMillion: 0 });
  });

  it("aplica por cima de uma base (atualização parcial)", () => {
    const base = san({ userLang: "es", enabled: true, agentLangs: { A: "en" }, glossary: ["Nimbus"] });
    const next = san({ optimize: true }, base);
    expect(next).toMatchObject({ userLang: "es", enabled: true, optimize: true, agentLangs: { A: "en" }, glossary: ["Nimbus"] });
  });

  it("nomes de agente perigosos ou inválidos são descartados (sem poluir protótipo)", () => {
    const raw = JSON.parse('{"agentLangs": {"__proto__": "en", "constructor": "en", "": "en", "ok": "fr", "ruim": "klingon", "a\\nb": "en"}}');
    const s = san(raw);
    expect(s.agentLangs).toEqual({ ok: "fr" });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.getPrototypeOf(s.agentLangs)).toBe(Object.prototype);
  });

  it("limita a quantidade de agentes e de termos do glossário", () => {
    const agents = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`a${i}`, "en"]));
    expect(Object.keys(san({ agentLangs: agents }).agentLangs)).toHaveLength(100);
    const g = Array.from({ length: 500 }, (_, i) => `T${i}`);
    expect(san({ glossary: g }).glossary).toHaveLength(200);
    expect(san({ glossary: ["A", "A", " ", "x".repeat(101), "B"] }).glossary).toEqual(["A", "B"]);
  });

  describe("provedor", () => {
    it("LM Studio sem endereço usa o padrão local; sem modelo a escolha é guardada (o serviço só ativa quando completo)", () => {
      expect(san({ provider: { kind: "lmstudio", model: "qwen" } }).provider).toMatchObject({ kind: "lmstudio", baseUrl: "http://127.0.0.1:1234/v1", model: "qwen" });
      // o usuário escolhe o provedor primeiro e digita o modelo depois: a escolha não pode ser descartada
      expect(san({ provider: { kind: "lmstudio" } }).provider).toMatchObject({ kind: "lmstudio", model: "" });
    });

    it("LM Studio apontado para fora da máquina é DESLIGADO (nunca envia texto à rede como se fosse local)", () => {
      for (const url of ["http://192.168.1.5:1234/v1", "https://api.example.com/v1", "http://localhost.evil.com/v1"]) {
        expect(san({ provider: { kind: "lmstudio", baseUrl: url, model: "m" } }).provider.kind, url).toBe("none");
      }
      expect(san({ provider: { kind: "lmstudio", baseUrl: "http://localhost:1234/v1", model: "m" } }).provider.kind).toBe("lmstudio");
    });

    it("compatível com a API aceita só endereço http(s); ftp vira vazio e tipo desconhecido vira 'nenhum'", () => {
      expect(san({ provider: { kind: "openai-compatible", baseUrl: "https://api.example.com/v1", model: "m" } }).provider).toMatchObject({ kind: "openai-compatible", baseUrl: "https://api.example.com/v1" });
      expect(san({ provider: { kind: "openai-compatible", baseUrl: "ftp://x", model: "m" } }).provider.baseUrl).toBe("");
      expect(san({ provider: { kind: "openai-compatible", baseUrl: "javascript:alert(1)", model: "m" } }).provider.baseUrl).toBe("");
      expect(san({ provider: { kind: "outro" } }).provider.kind).toBe("none");
    });

    it("envio externo só liga se for pedido explicitamente (boolean)", () => {
      expect(san({ provider: { allowExternal: "true" } }).provider.allowExternal).toBe(false);
      expect(san({ provider: { allowExternal: true } }).provider.allowExternal).toBe(true);
    });
  });

  it("orçamento: limites, política e valores absurdos", () => {
    expect(san({ tokenBudget: { perAgent: 5000, policy: "block" } }).tokenBudget).toEqual({ perAgent: 5000, policy: "block" });
    expect(san({ tokenBudget: { perAgent: -1, policy: "x" } }).tokenBudget).toEqual({ perAgent: 0, policy: "warn" });
    expect(san({ tokenBudget: { perAgent: 1e12 } }).tokenBudget.perAgent).toBe(0);
  });

  it("idioma do agente: o escolhido vence; shell nunca é traduzido; o resto usa o padrão", () => {
    const s = san({ defaultAgentLang: "en", agentLangs: { Claude: "es" } });
    expect(agentLangFor(s, "Claude")).toBe("es");
    expect(agentLangFor(s, "Outro", "claude-code")).toBe("en");
    for (const shell of ["powershell", "cmd", "bash", "shell-powershell", "pwsh"]) expect(agentLangFor(s, "T", shell)).toBe("original");
    // o usuário pode forçar um idioma até para um shell
    expect(agentLangFor(san({ agentLangs: { T: "en" } }), "T", "powershell")).toBe("en");
    expect(agentLangFor(s, "toString")).toBe("en"); // chave herdada do protótipo não conta
  });

  it("idioma inicial vem da lista do sistema e cai em inglês", () => {
    expect(detectInitialLang(["pt-BR", "en-US"])).toBe("pt");
    expect(detectInitialLang(["ko-KR", "ja-JP"])).toBe("ja");
    expect(detectInitialLang(["zh-Hans-CN"])).toBe("zh");
    expect(detectInitialLang(["ko-KR", 5, null])).toBe("en");
    expect(detectInitialLang([])).toBe("en");
  });
});
