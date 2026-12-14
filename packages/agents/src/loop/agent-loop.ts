import { redactString } from "@calixto/core";
import { SYSTEM_GUARDRAILS, detectInjection, wrapUntrusted } from "./untrusted.ts";
import {
  ToolArgumentError,
  type ChatMessage,
  type LoopEvent,
  type LoopResult,
  type ModelClient,
  type ModelReply,
  type Tool,
  type ToolCall,
  type ToolLogEntry,
} from "./types.ts";

export const DEFAULT_MAX_TURNS = 8;
/** Teto absoluto: nem um pedido (nem um modelo sequestrado) consegue passar disso. */
export const HARD_MAX_TURNS = 20;
export const MAX_TOOL_CALLS_PER_TURN = 4;
const PREVIEW_CHARS = 300;

export interface AgentLoopOptions {
  readonly model: ModelClient;
  readonly tools: readonly Tool<any>[];
  readonly prompt: string;
  readonly system?: string;
  readonly maxTurns?: number;
  readonly signal?: AbortSignal;
  readonly onEvent?: (event: LoopEvent) => void;
}

function preview(text: string): string {
  const safe = redactString(text).replace(/\s+/g, " ").trim();
  return safe.length > PREVIEW_CHARS ? `${safe.slice(0, PREVIEW_CHARS)}…` : safe;
}

function argsPreview(args: unknown): string {
  try {
    return preview(JSON.stringify(args) ?? "");
  } catch {
    return "(argumentos ilegíveis)";
  }
}

/**
 * O loop do agente, explícito: modelo -> chamadas de ferramenta -> executa -> devolve ao modelo -> repete.
 * Termina quando o modelo responde sem pedir ferramenta, ou ao bater em `maxTurns` (limite duro, sem loop infinito).
 * Toda chamada de ferramenta, aceita ou recusada, entra no log.
 */
export async function runAgentLoop(options: AgentLoopOptions): Promise<LoopResult> {
  const maxTurns = Math.min(Math.max(Math.floor(options.maxTurns ?? DEFAULT_MAX_TURNS), 1), HARD_MAX_TURNS);
  const byName = new Map(options.tools.map((t) => [t.spec.name, t] as const));
  const messages: ChatMessage[] = [
    { role: "system", content: options.system ?? SYSTEM_GUARDRAILS },
    { role: "user", content: options.prompt },
  ];
  const toolLog: ToolLogEntry[] = [];
  const models: string[] = [];
  const emit = (e: LoopEvent) => options.onEvent?.(e);
  const finish = (status: LoopResult["status"], answer: string, turns: number, error?: string): LoopResult => {
    emit({ kind: "end", status });
    return { status, answer, turns, toolLog, models, ...(error === undefined ? {} : { error }) };
  };

  const cancelled = (turn: number) => finish("cancelled", "", turn, "cancelado pelo usuário");
  for (let turn = 1; turn <= maxTurns; turn++) {
    if (options.signal?.aborted) return cancelled(turn - 1);
    emit({ kind: "turn", turn, model: options.model.id });
    let reply: ModelReply;
    try {
      reply = await options.model.chat({ messages, tools: options.tools.map((t) => t.spec), ...(options.signal ? { signal: options.signal } : {}) });
    } catch (err) {
      if (options.signal?.aborted) return cancelled(turn);
      return finish("model_error", "", turn, redactString(err instanceof Error ? err.message : String(err)));
    }
    models.push(options.model.id);

    if (reply.toolCalls.length === 0) return finish("done", reply.text, turn);

    messages.push({ role: "assistant", content: reply.text, toolCalls: reply.toolCalls });
    for (let i = 0; i < reply.toolCalls.length; i++) {
      if (options.signal?.aborted) return cancelled(turn);
      const call = reply.toolCalls[i]!;
      const entryBase = { turn, tool: call.name, args: argsPreview(call.arguments) };
      let output: string;
      let entry: ToolLogEntry;
      const started = Date.now();
      if (i >= MAX_TOOL_CALLS_PER_TURN) {
        output = `recusado: no máximo ${MAX_TOOL_CALLS_PER_TURN} chamadas de ferramenta por turno`;
        entry = { ...entryBase, ok: false, durationMs: 0, preview: output, injectionSuspected: false, refusedReason: "limite por turno" };
      } else {
        ({ output, entry } = await executeCall(call, byName, entryBase, started));
      }
      toolLog.push(entry);
      emit({ kind: "tool", entry });
      messages.push({ role: "tool", toolCallId: call.id, name: call.name, content: wrapUntrusted(call.name, output) });
    }
  }
  return finish("max_turns", "", maxTurns, `o agente não concluiu em ${maxTurns} turnos`);
}

async function executeCall(
  call: ToolCall,
  byName: ReadonlyMap<string, Tool<any>>,
  base: { turn: number; tool: string; args: string },
  started: number,
): Promise<{ output: string; entry: ToolLogEntry }> {
  const tool = byName.get(call.name);
  if (!tool) {
    const output = `recusado: a ferramenta '${call.name}' não existe. Disponíveis: ${[...byName.keys()].join(", ")}`;
    return { output, entry: { ...base, ok: false, durationMs: 0, preview: preview(output), injectionSuspected: false, refusedReason: "ferramenta fora da lista" } };
  }
  try {
    const args = tool.parse(call.arguments);
    const result = await tool.run(args);
    return { output: result, entry: { ...base, ok: true, durationMs: Date.now() - started, preview: preview(result), injectionSuspected: detectInjection(result) } };
  } catch (err) {
    const invalid = err instanceof ToolArgumentError;
    const message = err instanceof Error ? err.message : String(err);
    const output = `${invalid ? "argumentos inválidos" : "erro"}: ${redactString(message)}`;
    return {
      output,
      entry: { ...base, ok: false, durationMs: Date.now() - started, preview: preview(output), injectionSuspected: false, ...(invalid ? { refusedReason: "argumentos inválidos" } : {}) },
    };
  }
}
