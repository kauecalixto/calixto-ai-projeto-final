import type { ChatMessage, ModelClient, ModelReply, ModelRequest, ToolCall } from "./types.ts";

export interface OpenAiCompatOptions {
  /** Ex.: "google/gemini-2.0-flash"; só para o log. */
  readonly id: string;
  readonly baseUrl: string;
  readonly model: string;
  readonly apiKey: string;
  readonly timeoutMs?: number;
  readonly temperature?: number;
  readonly fetchImpl?: typeof fetch;
}

/** Provedores que falam o protocolo de chat com ferramentas "estilo OpenAI" (todos têm cota gratuita ou barata). */
export const PROVIDER_PRESETS: Readonly<Record<string, { baseUrl: string; model: string }>> = {
  google: { baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-2.0-flash" },
  groq: { baseUrl: "https://api.groq.com/openai/v1", model: "llama-3.3-70b-versatile" },
  nvidia: { baseUrl: "https://integrate.api.nvidia.com/v1", model: "nvidia/nemotron-3.5-lightning-30b-a3b" },
  openai: { baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" },
  deepseek: { baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat" },
  xai: { baseUrl: "https://api.x.ai/v1", model: "grok-3-mini" },
};

function toWire(m: ChatMessage): Record<string, unknown> {
  if (m.role === "assistant") {
    return {
      role: "assistant",
      content: m.content || null,
      ...(m.toolCalls?.length
        ? { tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.arguments ?? {}) } })) }
        : {}),
    };
  }
  if (m.role === "tool") return { role: "tool", tool_call_id: m.toolCallId, content: m.content };
  return { role: m.role, content: m.content };
}

function parseToolCalls(raw: unknown): ToolCall[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((c, i) => {
    const fn = (c as any)?.function ?? {};
    let args: unknown;
    try {
      args = typeof fn.arguments === "string" && fn.arguments.trim() ? JSON.parse(fn.arguments) : {};
    } catch {
      args = { __invalidJson: String(fn.arguments).slice(0, 200) };
    }
    return { id: String((c as any)?.id ?? `call_${i}`), name: String(fn.name ?? ""), arguments: args };
  });
}

export function createOpenAiCompatClient(options: OpenAiCompatOptions): ModelClient {
  const doFetch = options.fetchImpl ?? fetch;
  return {
    id: options.id,
    async chat(request: ModelRequest): Promise<ModelReply> {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 60_000);
      request.signal?.addEventListener("abort", () => controller.abort(), { once: true });
      try {
        const res = await doFetch(`${options.baseUrl.replace(/\/+$/, "")}/chat/completions`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${options.apiKey}` },
          body: JSON.stringify({
            model: options.model,
            temperature: options.temperature ?? 0,
            messages: request.messages.map(toWire),
            ...(request.tools.length
              ? { tools: request.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } })) }
              : {}),
          }),
          signal: controller.signal,
        });
        if (!res.ok) {
          const body = (await res.text()).slice(0, 300);
          // A chave nunca entra na mensagem: só o status e um trecho da resposta do servidor.
          const err = new Error(`${options.id}: HTTP ${res.status} ${body}`) as Error & { status: number };
          err.status = res.status;
          throw err;
        }
        const data: any = await res.json();
        const msg = data?.choices?.[0]?.message ?? {};
        return {
          text: typeof msg.content === "string" ? msg.content : "",
          toolCalls: parseToolCalls(msg.tool_calls),
          ...(typeof data?.usage?.prompt_tokens === "number" ? { promptTokens: data.usage.prompt_tokens } : {}),
          ...(typeof data?.usage?.completion_tokens === "number" ? { completionTokens: data.usage.completion_tokens } : {}),
        };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
