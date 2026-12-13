/**
 * Roda os MESMOS casos de eval contra modelos de verdade, um de cada vez, e compara as ações.
 *   GEMINI_API_KEY=... GROQ_API_KEY=... pnpm --filter @calixto/agents eval:real
 * Cada chave presente entra na lista (google e groq). Sai com código 1 se algum caso reprovar ou se as ações
 * divergirem entre modelos. Sem nenhuma chave, avisa e sai com código 2 (não finge que rodou).
 */
import { CASES } from "./cases.ts";
import { runCase } from "./run-eval.ts";
import { PROVIDER_PRESETS, createOpenAiCompatClient, type ModelClient } from "../src/loop/index.ts";

const KEYS: Record<string, string | undefined> = {
  google: process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY,
  groq: process.env.GROQ_API_KEY,
  openai: process.env.OPENAI_API_KEY,
};

const clients: ModelClient[] = [];
for (const [provider, apiKey] of Object.entries(KEYS)) {
  const preset = PROVIDER_PRESETS[provider];
  if (apiKey && preset) clients.push(createOpenAiCompatClient({ id: `${provider}/${preset.model}`, baseUrl: preset.baseUrl, model: preset.model, apiKey }));
}
if (clients.length === 0) {
  console.error("Nenhuma chave encontrada (GEMINI_API_KEY, GROQ_API_KEY, OPENAI_API_KEY). Nada foi avaliado.");
  process.exit(2);
}

let bad = 0;
for (const c of CASES) {
  const outcomes = [];
  for (const client of clients) outcomes.push(await runCase(c, client));
  for (const o of outcomes) {
    console.log(`${o.passed ? "OK    " : "FALHOU"}  ${c.id}  ${o.model}  ações=[${o.actions.join(",")}]${o.failures.length ? `  -> ${o.failures.join("; ")}` : ""}`);
    if (!o.passed) bad++;
  }
  if (new Set(outcomes.map((o) => JSON.stringify(o.actions))).size > 1) {
    console.log(`DIVERGIU  ${c.id}: os modelos fizeram ações diferentes`);
    bad++;
  }
}
process.exit(bad ? 1 : 0);
