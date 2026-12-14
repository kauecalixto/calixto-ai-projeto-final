import { describe, expect, it } from "vitest";
import { newLines, renderScreen } from "../src/pty/screen.ts";

const E = "\x1b";

describe("renderScreen: o que uma pessoa VÊ no terminal", () => {
  it("texto simples, CRLF e remoção de cores/títulos", () => {
    const raw = `${E}]0;titulo${"\x07"}${E}[31mvermelho${E}[0m\r\nsegunda linha\r\n`;
    expect(renderScreen(raw).lines).toEqual(["vermelho", "segunda linha"]);
  });

  it("posicionamento de cursor: palavras escritas em colunas separadas não colam (TUIs como Claude/Antigravity)", () => {
    // "Quick" na col 1, "safety" na col 7, "check" na col 14: só remover escapes daria "Quicksafetycheck"
    const raw = `${E}[2J${E}[1;1HQuick${E}[1;7Hsafety${E}[1;14Hcheck`;
    expect(renderScreen(raw).lines).toEqual(["Quick safety check"]);
  });

  it("repintura: ir ao topo e sobrescrever substitui o texto, apagar linha limpa o resto", () => {
    const raw = `primeira versao longa\r\n${E}[1;1H${E}[2Kcurta`;
    expect(renderScreen(raw).lines).toEqual(["curta"]);
  });

  it("limpar a tela (2J) descarta o conteúdo anterior; apagar até o fim (0K) corta a linha", () => {
    expect(renderScreen(`lixo${E}[2J${E}[Hnovo`).lines).toEqual(["novo"]);
    expect(renderScreen(`abcdef${E}[3D${E}[K`).lines).toEqual(["abc"]);
  });

  it("rolagem: linhas que saem da tela continuam no histórico, na ordem", () => {
    const raw = Array.from({ length: 12 }, (_, i) => `linha ${i + 1}`).join("\r\n");
    const lines = renderScreen(raw, 80, 5).lines;
    expect(lines[0]).toBe("linha 1");
    expect(lines[lines.length - 1]).toBe("linha 12");
    expect(lines).toHaveLength(12);
  });

  it("quebra de linha automática na largura do terminal", () => {
    expect(renderScreen("a".repeat(25), 20, 5).lines).toEqual(["a".repeat(20), "a".repeat(5)]);
  });

  it("sequências desconhecidas ou de modo (?25l, ?2004h, m) não mexem no texto", () => {
    expect(renderScreen(`${E}[?25l${E}[?2004hok${E}[?25h${E}[38;5;9mfim`).lines).toEqual(["okfim"]);
  });
});

describe("newLines", () => {
  it("devolve só o que não estava na tela antes (multiconjunto, em ordem)", () => {
    expect(newLines(["a", "b", "b"], ["a", "b", "b", "b", "c"])).toEqual(["b", "c"]);
    expect(newLines(["x"], ["x"])).toEqual([]);
    expect(newLines([], ["", "  ", "novo"])).toEqual(["novo"]);
  });
});
