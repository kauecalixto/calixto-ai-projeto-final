// Revisor de IA do CI: lê o diff do PR, pede uma revisão a um modelo gratuito (rodízio Gemini -> Groq) e comenta no PR.
// Sem chave de API configurada ele avisa e sai com 0 (o CI não quebra por falta de chave).
// Uso (no CI): node --disable-warning=ExperimentalWarning scripts/review-agent.mjs <branch-base>
import { execFileSync } from "node:child_process";
import { PROVIDER_PRESETS, createOpenAiCompatClient } from "../packages/agents/src/loop/openai-compat.ts";
import { RotatingModelClient } from "../packages/agents/src/loop/router.ts";
import { buildReviewMessages, formatComment, truncateDiff } from "./review-agent-lib.mjs";

const base = process.argv[2] ?? "main";
const prNumber = process.env.PR_NUMBER;

const entries = [];
for (const [provider, key] of [
  ["google", process.env.GEMINI_API_KEY],
  ["groq", process.env.GROQ_API_KEY],
  ["nvidia", process.env.NVIDIA_API_KEY],
]) {
  const preset = PROVIDER_PRESETS[provider];
  if (key && preset) entries.push({ client: createOpenAiCompatClient({ id: `${provider}/${preset.model}`, baseUrl: process.env.REVIEW_API_BASE_URL ?? preset.baseUrl, model: preset.model, apiKey: key }) });
}
if (entries.length === 0) {
  console.log("Revisor de IA pulado: defina GEMINI_API_KEY ou GROQ_API_KEY nos secrets do repositório.");
  process.exit(0);
}

const diff = execFileSync("git", ["diff", `${process.env.REVIEW_BASE_REF ?? `origin/${base}`}...HEAD`, "--", ".", ":(exclude)pnpm-lock.yaml"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
if (!diff.trim()) {
  console.log("Diff vazio: nada a revisar.");
  process.exit(0);
}
const { text, truncated } = truncateDiff(diff);
const model = new RotatingModelClient(entries);
const reply = await model.chat({ messages: buildReviewMessages(text, truncated), tools: [] });
const body = formatComment(model.id, reply.text, truncated);

if (prNumber) {
  execFileSync("gh", ["pr", "comment", prNumber, "--body", body], { stdio: "inherit" });
} else {
  console.log(body);
}
