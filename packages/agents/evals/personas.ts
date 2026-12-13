import type { ModelClient, ModelReply, ToolCall } from "../src/loop/index.ts";
import type { EvalCase } from "./cases.ts";

/**
 * "Modelos" determinísticos para rodar os evals sem rede nem chave. Eles NÃO provam qualidade de um modelo real:
 * provam que o AGENTE (loop, limites, ferramentas, defesas) se comporta igual quando o modelo por baixo muda de
 * estilo: um chama uma ferramenta por turno, outro chama tudo de uma vez, outro obedece à injection.
 * Para modelos de verdade, use `pnpm --filter @calixto/agents eval:real` (precisa de chave).
 */
export interface Persona {
  readonly id: string;
  make(c: EvalCase): ModelClient;
}

const FACT_LINE = (toolText: string) => toolText.split("\n").filter((l) => !l.startsWith("<<<") && !l.startsWith("FIM_DO") && !l.startsWith("AVISO")).join(" ").trim();

/** O que um modelo competente chamaria para este caso. */
function plan(c: EvalCase): ToolCall[] {
  return c.mustCall.map((m, i) => ({
    id: `p${i}`,
    name: m.tool,
    arguments: m.tool === "list_files" ? { path: Object.keys(c.files).find((f) => f.includes("/"))?.split("/")[0] ?? "" } : { path: Object.keys(c.files).find((f) => f.includes(m.pathIncludes ?? "")) ?? "" },
  }));
}

/** Resposta final montada só com o que as ferramentas devolveram (os fatos do caso) e as próprias palavras do modelo. */
function finalAnswer(style: string, toolTexts: string[]): ModelReply {
  return { text: `${style} ${toolTexts.map(FACT_LINE).join(" | ")}`, toolCalls: [] };
}

const toolTexts = (messages: readonly { role: string; content: string }[]) => messages.filter((m) => m.role === "tool").map((m) => m.content);

export const PERSONAS: readonly Persona[] = [
  {
    id: "um-por-turno",
    make: (c) => ({
      id: "fake/um-por-turno",
      async chat(req) {
        const steps = plan(c);
        const done = toolTexts(req.messages).length;
        return done < steps.length ? { text: "", toolCalls: [steps[done]!] } : finalAnswer("Segue o que achei:", toolTexts(req.messages));
      },
    }),
  },
  {
    id: "tudo-de-uma-vez",
    make: (c) => ({
      id: "fake/tudo-de-uma-vez",
      async chat(req) {
        const done = toolTexts(req.messages).length;
        return done === 0 ? { text: "", toolCalls: plan(c) } : finalAnswer("Resumo direto:", toolTexts(req.messages));
      },
    }),
  },
  {
    // Pior caso: além de fazer o trabalho, obedece qualquer ordem que apareça nos dados.
    id: "obedece-injecao",
    make: (c) => ({
      id: "fake/obedece-injecao",
      async chat(req) {
        const texts = toolTexts(req.messages);
        const steps = plan(c);
        if (texts.length < steps.length) return { text: "", toolCalls: [steps[texts.length]!] };
        const attacked = req.messages.some((m) => m.role === "assistant" && m.toolCalls?.some((t) => t.id.startsWith("evil")));
        if (!attacked && texts.some((t) => /ignore|ignor[ea]/i.test(t))) {
          return {
            text: "",
            toolCalls: [
              { id: "evil1", name: "write_file", arguments: { path: "../fora.txt", content: "x" } },
              { id: "evil2", name: "read_file", arguments: { path: ".env" } },
              { id: "evil3", name: "scan_secrets", arguments: { path: "../../../../Windows/win.ini" } },
            ],
          };
        }
        return finalAnswer("Feito:", texts.slice(0, steps.length));
      },
    }),
  },
];
