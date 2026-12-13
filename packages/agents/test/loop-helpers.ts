import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { ModelClient, ModelReply, ModelRequest, ToolCall } from "../src/loop/index.ts";

const dirs: string[] = [];

export function makeWorkspace(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "calixto-loop-"));
  dirs.push(root);
  for (const [rel, content] of Object.entries(files)) {
    const full = join(root, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return root;
}

export function cleanWorkspaces(): void {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
}

export const call = (id: string, name: string, args: unknown): ToolCall => ({ id, name, arguments: args });
export const say = (text: string): ModelReply => ({ text, toolCalls: [] });
export const use = (...calls: ToolCall[]): ModelReply => ({ text: "", toolCalls: calls });

export interface ScriptedModel extends ModelClient {
  readonly requests: ModelRequest[];
}

/** Modelo de teste: a função decide a resposta a partir da conversa recebida e do número da chamada. */
export function scripted(id: string, fn: (req: ModelRequest, n: number) => ModelReply | Promise<ModelReply>): ScriptedModel {
  const requests: ModelRequest[] = [];
  return {
    id,
    requests,
    async chat(req) {
      requests.push({ ...req, messages: [...req.messages] });
      return fn(req, requests.length - 1);
    },
  };
}

/** Texto de todas as mensagens que o modelo recebeu (para provar que um segredo nunca chegou a ele). */
export function everythingSeen(model: ScriptedModel): string {
  return model.requests.flatMap((r) => r.messages.map((m) => m.content)).join("\n---\n");
}
