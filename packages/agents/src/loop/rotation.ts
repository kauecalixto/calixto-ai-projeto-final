import { ValidationError } from "@calixto/core";
import { createOpenAiCompatClient, PROVIDER_PRESETS } from "./openai-compat.ts";
import { RotatingModelClient, type RotationEntry } from "./router.ts";

/** A cota gratuita é por modelo: vários modelos do mesmo provedor estendem o uso sem gastar nada. */
const MODELS_PER_PROVIDER: Readonly<Record<string, readonly string[]>> = {
  google: ["gemini-2.0-flash", "gemini-2.0-flash-lite", "gemini-1.5-flash"],
  groq: ["llama-3.3-70b-versatile", "llama-3.1-8b-instant"],
  nvidia: ["nvidia/nemotron-3-ultra-550b-a55b", "mistralai/mistral-large-4-1t-a52b", "nvidia/nemotron-3.5-lightning-30b-a3b"],
};

export const DEFAULT_PROVIDER_ORDER: readonly string[] = ["google", "groq", "nvidia"];

/**
 * Endereço do provedor. O ambiente do daemon (nunca a interface) pode apontar para outro servidor com
 * CALIXTO_<PROVEDOR>_BASE_URL, por exemplo um servidor local em testes; sem isso vale o endereço oficial.
 */
function baseUrlFor(provider: string, fallback: string): string {
  const override = process.env[`CALIXTO_${provider.toUpperCase()}_BASE_URL`];
  return override && /^https?:\/\//.test(override) ? override : fallback;
}

/**
 * Monta o rodízio na ordem pedida (o primeiro é o principal). Provedor sem chave configurada é pulado.
 * Sem nenhuma chave, falha com uma mensagem clara (nunca inventa resposta).
 */
export function buildRotation(
  providers: readonly string[],
  resolveKey: (provider: string) => string | null,
  fetchImpl?: typeof fetch,
): RotatingModelClient {
  const entries: RotationEntry[] = [];
  for (const provider of providers) {
    const preset = PROVIDER_PRESETS[provider];
    if (!preset) throw new ValidationError(`provedor sem suporte a ferramentas: ${provider}`);
    const apiKey = resolveKey(provider);
    if (!apiKey) continue;
    for (const model of MODELS_PER_PROVIDER[provider] ?? [preset.model]) {
      entries.push({
        client: createOpenAiCompatClient({ id: `${provider}/${model}`, baseUrl: baseUrlFor(provider, preset.baseUrl), model, apiKey, ...(fetchImpl ? { fetchImpl } : {}) }),
      });
    }
  }
  if (entries.length === 0) {
    throw new ValidationError(`nenhuma chave de API configurada para: ${providers.join(", ")}. Configure em Contas ou defina ${providers.map((p) => `${p.toUpperCase()}_API_KEY`).join(" / ")}.`);
  }
  return new RotatingModelClient(entries);
}
