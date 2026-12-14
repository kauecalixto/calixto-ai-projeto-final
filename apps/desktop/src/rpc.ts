import { methods, type MethodName } from "@calixto/protocol";
import { AgentsError, type AgentsClient } from "@calixto/protocol/client";
import { ZodError } from "zod";

export type RpcReply =
  | { ok: true; result: unknown }
  | { ok: false; error: { code: string; message: string } };

/**
 * Everything the renderer asks for passes through here. The renderer is treated as untrusted: the method must be
 * one the contract defines (never `hello`), the parameters are validated HERE before they reach the daemon, and
 * errors are reduced to a code and a safe message. Nothing thrown here carries a stack to the renderer.
 */
export async function forward(getClient: () => Promise<AgentsClient>, method: unknown, params: unknown): Promise<RpcReply> {
  if (typeof method !== "string" || !Object.hasOwn(methods, method)) {
    return { ok: false, error: { code: "METHOD_NOT_FOUND", message: "unknown method" } };
  }
  const name = method as MethodName;
  try {
    const validated = methods[name].params.parse(params ?? {});
    const client = await getClient();
    const result = await client.request(name, validated as never);
    return { ok: true, result };
  } catch (error) {
    if (error instanceof ZodError) {
      const first = error.issues[0];
      const where = first && first.path.length > 0 ? ` (${first.path.join(".")})` : "";
      return { ok: false, error: { code: "INVALID_PARAMS", message: `invalid parameters${where}` } };
    }
    if (error instanceof AgentsError) return { ok: false, error: { code: error.code, message: error.message } };
    return { ok: false, error: { code: "INTERNAL", message: "internal error" } };
  }
}
