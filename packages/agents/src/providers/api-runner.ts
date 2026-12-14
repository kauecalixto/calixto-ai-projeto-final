import type { Context, Encryptor } from "@calixto/core";
import { ValidationError, getAccountApiKey, listAccounts } from "@calixto/core";

export interface ProviderExecutionOptions {
  readonly provider: string;
  readonly model: string;
  readonly prompt: string;
  readonly apiKey?: string;
  readonly accountId?: string;
  readonly maxTokens?: number;
  readonly temperature?: number;
  readonly stream?: boolean;
  readonly timeoutMs?: number;
  readonly maxRetries?: number;
  readonly onChunk?: (chunk: string) => void;
}

export interface ProviderExecutionResult {
  readonly reply: string;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly latencyMs: number;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class ApiRunner {
  readonly #ctx: Context;
  readonly #enc?: Encryptor | undefined;

  constructor(ctx: Context, enc?: Encryptor | undefined) {
    this.#ctx = ctx;
    this.#enc = enc;
  }

  resolveApiKey(provider: string, accountId?: string, overrideKey?: string): string | null {
    if (overrideKey && overrideKey.trim().length > 0) {
      return overrideKey.trim();
    }
    if (accountId && this.#enc) {
      return getAccountApiKey(this.#ctx, this.#enc, accountId);
    }
    // Look for active account of provider
    const accounts = listAccounts(this.#ctx, provider);
    const active = accounts.find((a) => a.active);
    if (active && this.#enc) {
      return getAccountApiKey(this.#ctx, this.#enc, active.id);
    }
    // Check environment variables
    const envKey = `${provider.toUpperCase()}_API_KEY`;
    return process.env[envKey] ?? null;
  }

  async execute(options: ProviderExecutionOptions): Promise<ProviderExecutionResult> {
    const startTime = Date.now();
    const apiKey = this.resolveApiKey(options.provider, options.accountId, options.apiKey);

    const maxRetries = options.maxRetries ?? 3;
    const timeoutMs = options.timeoutMs ?? 60_000;

    let attempt = 0;
    while (attempt < maxRetries) {
      attempt++;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const result = await this.#executeProvider(options, apiKey, controller.signal);
        clearTimeout(timer);
        const latencyMs = Date.now() - startTime;
        return {
          ...result,
          latencyMs,
        };
      } catch (err: any) {
        clearTimeout(timer);
        const isRateLimit = err?.status === 429 || /rate limit|quota/i.test(err?.message || "");
        const isTransient = err?.status >= 500 || /econnreset|timeout/i.test(err?.message || "");

        if ((isRateLimit || isTransient) && attempt < maxRetries) {
          const backoff = Math.min(1000 * Math.pow(2, attempt), 10_000);
          await sleep(backoff);
          continue;
        }
        throw err;
      }
    }

    throw new Error(`Execution failed after ${maxRetries} attempts.`);
  }

  async #executeProvider(
    options: ProviderExecutionOptions,
    apiKey: string | null,
    signal: AbortSignal,
  ): Promise<{ reply: string; promptTokens: number; completionTokens: number }> {
    const provider = options.provider.toLowerCase();

    // Local providers (Ollama, LM Studio) do not require API keys
    if (provider === "ollama") {
      return this.#callOllama(options, signal);
    }

    if (!apiKey) {
      // If no API key configured, provide structured informational response
      return {
        reply: `[Calixto AI - ${options.provider.toUpperCase()}] Chave de API não configurada para o provedor '${options.provider}'. Configure uma conta em Configurações > Contas ou defina a variável ${options.provider.toUpperCase()}_API_KEY.`,
        promptTokens: 0,
        completionTokens: 0,
      };
    }

    if (provider === "openai" || provider === "deepseek" || provider === "xai") {
      return this.#callOpenAiCompatible(options, apiKey, signal);
    }

    if (provider === "anthropic") {
      return this.#callAnthropic(options, apiKey, signal);
    }

    if (provider === "google") {
      return this.#callGemini(options, apiKey, signal);
    }

    // Nenhum provedor conhecido: erro de verdade, nunca uma resposta inventada.
    throw new ValidationError(`provedor desconhecido: ${options.provider}`);
  }

  async #callOpenAiCompatible(
    options: ProviderExecutionOptions,
    apiKey: string,
    signal: AbortSignal,
  ): Promise<{ reply: string; promptTokens: number; completionTokens: number }> {
    let baseUrl = "https://api.openai.com/v1";
    if (options.provider === "deepseek") baseUrl = "https://api.deepseek.com/v1";
    if (options.provider === "xai") baseUrl = "https://api.x.ai/v1";

    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: options.model,
        messages: [{ role: "user", content: options.prompt }],
        max_tokens: options.maxTokens ?? 1024,
        temperature: options.temperature ?? 0.7,
        stream: false,
      }),
      signal,
    });

    if (!res.ok) {
      const text = await res.text();
      const err: any = new Error(`API error ${res.status}: ${text}`);
      err.status = res.status;
      throw err;
    }

    const data: any = await res.json();
    const reply = data.choices?.[0]?.message?.content ?? "";
    const promptTokens = data.usage?.prompt_tokens ?? Math.round(options.prompt.length / 4);
    const completionTokens = data.usage?.completion_tokens ?? Math.round(reply.length / 4);

    return { reply, promptTokens, completionTokens };
  }

  async #callAnthropic(
    options: ProviderExecutionOptions,
    apiKey: string,
    signal: AbortSignal,
  ): Promise<{ reply: string; promptTokens: number; completionTokens: number }> {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: options.model,
        messages: [{ role: "user", content: options.prompt }],
        max_tokens: options.maxTokens ?? 1024,
      }),
      signal,
    });

    if (!res.ok) {
      const text = await res.text();
      const err: any = new Error(`Anthropic API error ${res.status}: ${text}`);
      err.status = res.status;
      throw err;
    }

    const data: any = await res.json();
    const reply = data.content?.[0]?.text ?? "";
    const promptTokens = data.usage?.input_tokens ?? 0;
    const completionTokens = data.usage?.output_tokens ?? 0;

    return { reply, promptTokens, completionTokens };
  }

  async #callGemini(
    options: ProviderExecutionOptions,
    apiKey: string,
    signal: AbortSignal,
  ): Promise<{ reply: string; promptTokens: number; completionTokens: number }> {
    const model = options.model || "gemini-2.0-flash";
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: options.prompt }] }],
      }),
      signal,
    });

    if (!res.ok) {
      const text = await res.text();
      const err: any = new Error(`Gemini API error ${res.status}: ${text}`);
      err.status = res.status;
      throw err;
    }

    const data: any = await res.json();
    const reply = data.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
    const promptTokens = data.usageMetadata?.promptTokenCount ?? 0;
    const completionTokens = data.usageMetadata?.candidatesTokenCount ?? 0;

    return { reply, promptTokens, completionTokens };
  }

  async #callOllama(
    options: ProviderExecutionOptions,
    signal: AbortSignal,
  ): Promise<{ reply: string; promptTokens: number; completionTokens: number }> {
    const host = process.env.OLLAMA_HOST || "http://127.0.0.1:11434";
    const res = await fetch(`${host}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: options.model,
        prompt: options.prompt,
        stream: false,
      }),
      signal,
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Ollama error ${res.status}: ${text}`);
    }

    const data: any = await res.json();
    return {
      reply: data.response ?? "",
      promptTokens: data.prompt_eval_count ?? 0,
      completionTokens: data.eval_count ?? 0,
    };
  }
}
