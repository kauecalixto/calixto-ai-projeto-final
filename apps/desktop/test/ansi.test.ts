import { describe, expect, it } from "vitest";
import { renderAnsiToDom } from "../renderer/ansi.js";

// JSDOM / Mock Container
function createContainer() {
  const children: any[] = [];
  return {
    children,
    replaceChildren() {
      children.length = 0;
    },
    appendChild(child: any) {
      children.push(child);
    },
  };
}

describe("8 & 10. Execução Interativa: ANSI, Cores e Pesquisa no Terminal", () => {
  it("converte sequências de escape ANSI em spans estilizados com classes CSS de cores", () => {
    // Simula ambiente de DOM simples
    (globalThis as any).document = {
      createElement: (tag: string) => ({
        tag,
        className: "",
        classList: {
          classes: [] as string[],
          add(c: string) {
            this.classes.push(c);
          },
          contains(c: string) {
            return this.classes.includes(c);
          },
        },
        textContent: "",
      }),
    };

    const container = createContainer();
    const rawAnsi = "\x1B[1;32mSucesso na Compilação\x1B[0m\n\x1B[31mErro Crítico\x1B[0m";

    renderAnsiToDom(rawAnsi, container as any);
    expect(container.children.length).toBeGreaterThanOrEqual(2);

    // Primeiro nó deve ser verde e negrito
    const greenNode = container.children[0];
    expect(greenNode.textContent).toBe("Sucesso na Compilação");
    expect(greenNode.classList.contains("ansi-green")).toBe(true);
    expect(greenNode.classList.contains("ansi-bold")).toBe(true);

    // Segundo nó deve ser vermelho
    const redNode = container.children.find((c: any) => c.textContent === "Erro Crítico");
    expect(redNode).toBeDefined();
    expect(redNode.classList.contains("ansi-red")).toBe(true);
  });

  it("destaca ocorrências de busca de texto sem quebrar classes de estilo ANSI", () => {
    const container = createContainer();
    const rawAnsi = "\x1B[36mConstruindo módulo backend para o cliente\x1B[0m";

    renderAnsiToDom(rawAnsi, container as any, "backend");
    const matchNode = container.children.find((c: any) => c.textContent === "backend");
    expect(matchNode).toBeDefined();
    expect(matchNode.classList.contains("terminal-search-highlight")).toBe(true);
    expect(matchNode.classList.contains("ansi-cyan")).toBe(true);
  });
});
