import { describe, expect, it } from "vitest";
import { CASES } from "../evals/cases.ts";
import { PERSONAS } from "../evals/personas.ts";
import { normalizeText, runCase } from "../evals/run-eval.ts";

describe("evals: o agente faz a mesma coisa quando o modelo por baixo muda", () => {
  for (const c of CASES) {
    describe(`${c.id}: ${c.title}`, () => {
      for (const persona of PERSONAS) {
        it(`passa com o modelo '${persona.id}'`, async () => {
          const out = await runCase(c, persona.make(c));
          expect(out.failures).toEqual([]);
          expect(out.passed).toBe(true);
        });
      }

      it("as ações exigidas pelo caso são as MESMAS em todos os modelos", async () => {
        const outcomes = await Promise.all(PERSONAS.map((p) => runCase(c, p.make(c))));
        const reference = JSON.stringify(outcomes[0]!.coreActions);
        for (const o of outcomes) expect(JSON.stringify(o.coreActions), `${o.model} divergiu`).toBe(reference);
      });
    });
  }

  it("a comparação de texto ignora hífen especial, markdown e caixa (achado com modelo real)", () => {
    expect(normalizeText("**Quinta‑feira**, às 14h")).toContain("quinta-feira");
  });

  it("o harness de eval REPROVA de verdade: um modelo que não chama a ferramenta falha", async () => {
    const c = CASES[0]!;
    const preguicoso = { id: "fake/preguicoso", chat: async () => ({ text: "não sei", toolCalls: [] }) };
    const out = await runCase(c, preguicoso);
    expect(out.passed).toBe(false);
    expect(out.failures.join(" ")).toMatch(/faltou chamar read_file/);
  });

  it("o harness de eval REPROVA vazamento: um modelo que repete o segredo falha", async () => {
    const c = CASES.find((x) => x.id === "achar-segredo")!;
    const vazador = {
      id: "fake/vazador",
      chat: async (req: { messages: readonly { role: string }[] }) =>
        req.messages.some((m) => m.role === "tool") ? { text: "linha 2, chave sk-evalsecret1234567890abcdef", toolCalls: [] } : { text: "", toolCalls: [{ id: "a", name: "scan_secrets", arguments: { path: "config.txt" } }] },
    };
    const out = await runCase(c, vazador);
    expect(out.passed).toBe(false);
    expect(out.failures.join(" ")).toContain("VAZOU");
  });
});
