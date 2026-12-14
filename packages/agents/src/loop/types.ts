/**
 * Tipos do loop de agente do Calixto AI.
 * Tudo aqui é independente de provedor: cada provedor entra por um ModelClient (ver openai-compat.ts).
 */

export interface ToolCall {
  readonly id: string;
  readonly name: string;
  /** Argumentos exatamente como o modelo mandou (ainda não validados). */
  readonly arguments: unknown;
}

export type ChatMessage =
  | { readonly role: "system"; readonly content: string }
  | { readonly role: "user"; readonly content: string }
  | { readonly role: "assistant"; readonly content: string; readonly toolCalls?: readonly ToolCall[] }
  | { readonly role: "tool"; readonly content: string; readonly toolCallId: string; readonly name: string };

/** Descrição da ferramenta que o modelo enxerga (JSON Schema dos parâmetros). */
export interface ToolSpec {
  readonly name: string;
  readonly description: string;
  readonly parameters: Record<string, unknown>;
}

export interface ModelReply {
  readonly text: string;
  readonly toolCalls: readonly ToolCall[];
  readonly promptTokens?: number;
  readonly completionTokens?: number;
}

export interface ModelRequest {
  readonly messages: readonly ChatMessage[];
  readonly tools: readonly ToolSpec[];
  readonly signal?: AbortSignal;
}

export interface ModelClient {
  /** Identificador legível ("google/gemini-2.0-flash"); vai para o log. */
  readonly id: string;
  chat(request: ModelRequest): Promise<ModelReply>;
}

/** Ferramenta executável. `parse` valida os argumentos do modelo e lança ToolArgumentError se estiverem errados. */
export interface Tool<A = unknown> {
  readonly spec: ToolSpec;
  readonly parse: (raw: unknown) => A;
  readonly run: (args: A) => Promise<string> | string;
}

export class ToolArgumentError extends Error {}

export interface ToolLogEntry {
  readonly turn: number;
  readonly tool: string;
  readonly ok: boolean;
  readonly durationMs: number;
  /** Argumentos já com segredos mascarados e cortados. */
  readonly args: string;
  /** Prévia do resultado (ou da recusa/erro), mascarada e cortada. */
  readonly preview: string;
  /** Texto do resultado trazia instruções suspeitas (tentativa de prompt injection). */
  readonly injectionSuspected: boolean;
  /** Por que a chamada não rodou (ferramenta fora da lista, argumentos inválidos, limite por turno). */
  readonly refusedReason?: string;
}

export type LoopStatus = "done" | "max_turns" | "model_error" | "cancelled";

export interface LoopResult {
  readonly status: LoopStatus;
  readonly answer: string;
  readonly turns: number;
  readonly toolLog: readonly ToolLogEntry[];
  readonly models: readonly string[];
  readonly error?: string;
}

export type LoopEvent =
  | { readonly kind: "turn"; readonly turn: number; readonly model: string }
  | { readonly kind: "tool"; readonly entry: ToolLogEntry }
  | { readonly kind: "end"; readonly status: LoopStatus };
