import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { cleanTuiReply } from "../../../packages/agents/src/reply-clean.ts";

type Clean = (raw: string, prompt: string, opts?: { dedent?: boolean }) => string;
const load = async (): Promise<Clean> =>
  ((await import(pathToFileURL(resolve(import.meta.dirname, "../renderer/reply-clean.js")).href)) as { cleanAgentReply: Clean }).cleanAgentReply;

const NL = "\n";
// Capturas reais (Claude Code e Codex reais, app 0.1.0-dev.20261118.98c64b56e, 2026-11-18): o eco da pergunta foi quebrado
// pela largura da tela e o Codex acrescenta "Worked for" e o rodapé do modelo. Antes o chat mostrava "ele serve." no começo.
const PERGUNTA = "Por favor, explique em duas frases curtas o que é um terminal de computador e para que ele serve.";
const CLAUDE = [
  "❯ Por favor, explique em duas frases curtas o que é um terminal de computador e para que",
  "  ele serve.",
  "",
  "● Um terminal de computador é uma janela de texto na qual você digita comandos para falar",
  "  diretamente com o sistema operacional, em vez de clicar em ícones. Ele serve para",
  "  executar tarefas como instalar programas e gerenciar arquivos de forma rápida.",
  "",
  "✻ Churned for 3s",
  "",
  "────────────────────────────────────────",
  "❯ ",
  "────────────────────────────────────────",
  "  ? for shortcuts",
].join(NL);
const CODEX = [
  "› Por favor, explique em duas frases curtas o que é um terminal de computador e para que",
  "  ele serve.",
  "",
  "• Um terminal é uma interface de texto para interagir com o computador. Ele serve para",
  "  executar comandos e realizar tarefas, como abrir programas e gerenciar arquivos.",
  "  Worked for 1s • 18:13",
  "",
  "› Ask Codex to do anything",
  "  GPT-6-Luna default · ~ · Explique o terminal de computador",
].join(NL);

describe("limpeza da resposta no chat (renderer/reply-clean.js)", () => {
  it("Claude Code: tira o eco INTEIRO (inclusive a linha quebrada 'ele serve.'), o status e o rodapé", async () => {
    const clean = await load();
    expect(clean(CLAUDE, PERGUNTA)).toBe(
      [
        "Um terminal de computador é uma janela de texto na qual você digita comandos para falar",
        "  diretamente com o sistema operacional, em vez de clicar em ícones. Ele serve para",
        "  executar tarefas como instalar programas e gerenciar arquivos de forma rápida.",
      ].join(NL), // o recuo das linhas seguintes é mantido no chat
    );
  });

  it("Codex: tira o eco, 'Worked for', o convite do prompt e o rodapé do modelo", async () => {
    const clean = await load();
    const out = clean(CODEX, PERGUNTA);
    expect(out).toBe(
      ["Um terminal é uma interface de texto para interagir com o computador. Ele serve para", "  executar comandos e realizar tarefas, como abrir programas e gerenciar arquivos."].join(NL),
    );
    expect(out).not.toMatch(/Worked for|GPT-|Ask Codex|ele serve\.$/);
  });

  it("eco cortado com reticências pelo Codex ('…') também sai, e resposta que começa parecida NÃO é apagada", async () => {
    const clean = await load();
    const curto = ["› Por favor, explique em duas frases curtas o que é um terminal de computador e para…", "", "• Resposta curta."].join(NL);
    expect(clean(curto, PERGUNTA)).toBe("Resposta curta.");
    // a linha seguinte ao eco só é descartada se CONTINUA a pergunta: uma resposta de verdade fica
    const resposta = ["❯ Diga oi", "Oi! Tudo bem?"].join(NL);
    expect(clean(resposta, "Diga oi")).toBe("Oi! Tudo bem?");
  });

  it("os testes antigos do chat continuam valendo: lista indentada e resposta de uma linha", async () => {
    const clean = await load();
    expect(clean(["❯ liste duas cores", "● 1. azul", "  2. verde", "", "", "", "Fim."].join(NL), "liste duas cores")).toBe(["1. azul", "  2. verde", "", "Fim."].join(NL));
    expect(clean("❯", "oi")).toBe("❯");
  });

  it("PARIDADE com o daemon (que limpa antes de traduzir): mesma saída nas mesmas capturas, só a calha muda", async () => {
    const clean = await load();
    for (const [nome, raw] of [["claude", CLAUDE], ["codex", CODEX]] as const) {
      expect(clean(raw, PERGUNTA, { dedent: true }), nome).toBe(cleanTuiReply(raw, PERGUNTA));
    }
  });
});
