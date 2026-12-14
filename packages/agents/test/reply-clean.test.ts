import { describe, expect, it } from "vitest";
import { cleanTuiReply } from "../src/reply-clean.ts";

// Capturas reais (Claude Code 2.1 e Codex, 2026-11-18), só com o texto traduzido pelo Language Engine trocado por um genérico.
const SENT = "Please explain in two short sentences what a computer terminal is and what it serves.";

const CLAUDE = [
  `❯ ${SENT}`,
  "",
  "● A terminal is a text-based window where you type commands and the computer answers with",
  "  text, letting you control the system directly without a graphical interface. It serves",
  "  as a direct channel to the operating system and its programs.",
  "",
  "✻ Brewed for 1s",
  "",
  "────────────────────────────────────────",
  "❯ ",
  "────────────────────────────────────────",
  "  ? for shortcuts",
].join("\n");

const CODEX = [
  `› ${SENT}`,
  "",
  "• A computer terminal is a text-based interface for entering commands and viewing",
  "  output.",
  "  Worked for 2s • 14:41",
  "",
  "› Ask Codex to do anything",
  "  GPT-6-Luna default · ~",
].join("\n");

describe("cleanTuiReply: só a resposta do agente vai ao tradutor", () => {
  it("Claude Code: tira o eco da pergunta, a linha de status, a régua, o prompt vazio e o rodapé", () => {
    const out = cleanTuiReply(CLAUDE, SENT);
    expect(out).toBe(
      [
        "A terminal is a text-based window where you type commands and the computer answers with",
        "text, letting you control the system directly without a graphical interface. It serves",
        "as a direct channel to the operating system and its programs.",
      ].join("\n"),
    );
  });

  it("Codex: tira o eco, 'Worked for', o convite do prompt e o rodapé do modelo; mantém a resposta", () => {
    const out = cleanTuiReply(CODEX, SENT);
    expect(out).toBe(["A computer terminal is a text-based interface for entering commands and viewing", "output."].join("\n"));
  });

  it("o eco é reconhecido mesmo quebrado em outro espaçamento", () => {
    expect(cleanTuiReply(`❯   Please explain   in two short sentences\nOK`, SENT)).toBe("OK");
  });

  it("NUNCA apaga resposta de verdade: listas, a palavra 'tokens', 'for 5 s' e código ficam", () => {
    const answer = [
      "• Tokens are the units a model reads.",
      "* Wait for 5 s before retrying.",
      "- Use `ls -la` to list files.",
      "```bash",
      "echo ✻ not a spinner",
      "```",
    ].join("\n");
    expect(cleanTuiReply(answer, SENT)).toBe(answer.replace(/^• /, ""));
  });

  it("uma linha de código que começa com '>' mas não repete a pergunta é mantida", () => {
    expect(cleanTuiReply("> quote from the docs\nanswer", SENT)).toBe("> quote from the docs\nanswer");
  });

  it("se só sobrar interface, devolve o texto como veio (nunca uma resposta vazia)", () => {
    expect(cleanTuiReply("✻ Brewed for 1s\n  ? for shortcuts", SENT)).toBe("✻ Brewed for 1s\n  ? for shortcuts");
    expect(cleanTuiReply("", SENT)).toBe("");
  });

  it("sem pergunta conhecida: ainda tira as linhas de status", () => {
    expect(cleanTuiReply("Answer\n✻ Cogitated for 3s", "")).toBe("Answer");
  });
});

describe("cleanTuiReply: a calha de 2 espaços da TUI", () => {
  it("tira a calha das linhas seguintes ao marcador, para a frase quebrada pela tela voltar a ser prosa", () => {
    const raw = ["● Um terminal é uma janela de texto onde você digita comandos e o computador responde com", "  texto, sem interface gráfica."].join("\n");
    expect(cleanTuiReply(raw, "")).toBe(["Um terminal é uma janela de texto onde você digita comandos e o computador responde com", "texto, sem interface gráfica."].join("\n"));
  });

  it("recuo maior que a calha (código, lista aninhada) continua recuado", () => {
    const raw = ["● Run this:", "      pnpm install", "  Then wait."].join("\n");
    expect(cleanTuiReply(raw, "")).toBe(["Run this:", "    pnpm install", "Then wait."].join("\n"));
  });

  it("sem marcador não mexe no recuo (texto que não veio de TUI)", () => {
    const raw = ["Plain text", "  indented line"].join("\n");
    expect(cleanTuiReply(raw, "")).toBe(raw);
  });
});
