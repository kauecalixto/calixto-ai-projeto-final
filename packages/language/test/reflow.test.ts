import { describe, expect, it } from "vitest";
import { LanguageEngine, ProviderRegistry, reflowTerminalText, type TranslateRequest, type TranslationProvider } from "../src/index.ts";

/** Quebra um texto como um terminal de largura fixa (corta no meio da palavra, como o ConPTY). */
const hardWrap = (text: string, width: number): string => text.match(new RegExp(`.{1,${width}}`, "gs"))!.join("\n");

describe("religar quebras de linha do terminal", () => {
  it("quebra DURA no meio da palavra (caso real do ConPTY de 80 colunas) volta a ser uma frase", () => {
    const sentence = "RECEBIDO<<Corrija o erro de login em `src/auth/login.ts` e não modifique os dados antes de informar-me.>>";
    const wrapped = hardWrap(sentence, 80);
    expect(wrapped.split("\n").length).toBeGreaterThan(1);
    expect(reflowTerminalText(wrapped, 80)).toBe(sentence);
  });

  it("quebra MOLE de TUI (por palavras, perto da margem, frase sem terminar) junta com espaço", () => {
    const a = "Eu corrigi o erro de login e não alterei o banco de dados como você pediu, mas";
    const b = "ainda preciso que você revise o resultado final.";
    expect(a.length).toBeGreaterThanOrEqual(60);
    expect(reflowTerminalText(`${a}\n${b}`, 80)).toBe(`${a} ${b}`);
  });

  it("NÃO junta o que não é prosa quebrada: código, stack, lista, comando, erro, frase terminada, linha curta e parágrafos", () => {
    const keep = [
      "Corrigi o erro e rodei os testes que você pediu para conferir tudo isso agora.\nDepois revisei o código.", // termina em ponto
      "Primeiro passo do plano de trabalho que estamos seguindo hoje neste projeto aqui\n- segundo item da lista",
      "Veja o resultado completo do comando que rodei agora há pouco nesta pasta aqui:\n    at handler (C:\\proj\\a.ts:10:5)",
      "Texto curto\nOutro texto curto",
      "Primeiro parágrafo que ocupa praticamente a linha toda sem terminar com pontuação aqui\n\nSegundo parágrafo.",
      "Rodei o comando completo de testes da suíte inteira do projeto agora mesmo aqui e\n$ pnpm -r test",
      "Houve uma falha ao rodar o comando completo de testes da suíte inteira do projeto aqui\nTypeError: x is not a function",
      "╭──────────────────────────────────────────────────────────────────────────────╮\n│ > texto                                                                      │",
    ];
    for (const t of keep) expect(reflowTerminalText(t, 80), t).toBe(t);
  });

  it("não altera texto que não tem nada para religar e aceita larguras estranhas", () => {
    expect(reflowTerminalText("uma linha só", 80)).toBe("uma linha só");
    expect(reflowTerminalText("", 80)).toBe("");
    expect(reflowTerminalText("a\nb", 0)).toBe("a\nb");
    expect(reflowTerminalText("a\r\nb", 80)).toBe("a\nb");
  });
});

describe("tradução da resposta do agente (entrada) ve a frase inteira (REGRESSÃO do ponta a ponta com o LM Studio real)", () => {
  it("o provedor recebe a frase inteira, não os pedaços da quebra do terminal; o original continua com as quebras", async () => {
    const seen: string[] = [];
    const spy: TranslationProvider = {
      id: "spy", kind: "local", supports: () => true, available: async () => true,
      translate: async (req: TranslateRequest) => {
        seen.push(req.text);
        return { text: "Fix the login error and do not change the database before informing me, as you asked in the beginning." };
      },
    };
    const registry = new ProviderRegistry();
    registry.register(spy);
    const engine = new LanguageEngine({ registry });
    const sentence = "Eu corrigi o erro de login e não alterei o banco de dados antes de informar você, como você pediu no começo.";
    const screen = hardWrap(sentence, 40);
    expect(screen.split("\n").length).toBeGreaterThan(2);
    const r = await engine.processInbound(screen, { userLang: "en", agentLang: "pt", translate: true, wrapWidth: 40 });
    expect(r.original).toBe(screen); // o original nunca é alterado
    expect(seen).toHaveLength(1);
    expect(seen[0]).toBe(sentence); // a frase inteira, sem quebras
    expect(r.translated).toBe(true);
  });
});
