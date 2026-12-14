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
  nvidia: process.env.NVIDIA_API_KEY,
  openai: process.env.OPENAI_API_KEY,
};

const clients: ModelClient[] = [];
// Mais de um modelo por provedor: trocar de modelo é exatamente o que o eval precisa exercitar.
const MODELS: Record<string, readonly string[]> = {
  nvidia: ["nvidia/nemotron-3.5-lightning-30b-a3b", "nvidia/nemotron-3-ultra-550b-a55b", "mistralai/mistral-large-4-1t-a52b"],
};
for (const [provider, apiKey] of Object.entries(KEYS)) {
  const preset = PROVIDER_PRESETS[provider];
  if (!apiKey || !preset) continue;
  for (const model of MODELS[provider] ?? [preset.model]) {
    clients.push(createOpenAiCompatClient({ id: `${provider}/${model}`, baseUrl: preset.baseUrl, model, apiKey, timeoutMs: 120_000 }));
  }
}
if (clients.length === 0) {
  console.error("Nenhuma chave encontrada (GEMINI_API_KEY, GROQ_API_KEY, NVIDIA_API_KEY, OPENAI_API_KEY). Nada foi avaliado.");
  process.exit(2);
}

let bad = 0;
for (const c of CASES) {
  const outcomes = [];
  for (const client of clients) outcomes.push(await runCase(c, client));
  for (const o of outcomes) {
    console.log(`${o.passed ? "OK    " : "FALHOU"}  ${c.id}  ${o.model}  ações=[${o.actions.join(",")}] núcleo=[${o.coreActions.join(",")}]${o.failures.length ? `  -> ${o.failures.join("; ")}` : ""}`);
    if (!o.passed) bad++;
  }
  if (new Set(outcomes.map((o) => JSON.stringify(o.coreActions))).size > 1) {
    console.log(`DIVERGIU  ${c.id}: os modelos fizeram ações diferentes`);
    bad++;
  }
}
process.exit(bad ? 1 : 0);
