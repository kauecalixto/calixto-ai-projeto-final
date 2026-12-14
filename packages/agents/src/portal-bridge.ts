// Ponte daemon -> app para os portais. O navegador (WebContentsView) vive no processo principal do app, não no daemon:
// quando um agente pede `calixto portal navigate|snapshot|click|fill`, o daemon publica um evento `portal.request`,
// o app executa no portal de verdade e responde pelo método `portal.bridgeReply` (que só o app pode chamar).
import { randomUUID } from "node:crypto";
import { ValidationError } from "@calixto/core";
import { LimitError } from "./pty/manager.ts";

export type PortalOp =
  | { op: "navigate"; nodeId: string; url: string }
  | { op: "tree"; nodeId: string }
  | { op: "click"; nodeId: string; selector?: string; text?: string }
  | { op: "fill"; nodeId: string; selector: string; value: string }
  | { op: "cancel"; nodeId: string }
  | { op: "press"; nodeId: string; key: string }
  | { op: "scroll"; nodeId: string; key: string }
  | { op: "wait"; nodeId: string; selector?: string; text?: string; timeoutMs?: number }
  | { op: "eval"; nodeId: string; expression: string }
  | { op: "text"; nodeId: string; selector?: string }
  | { op: "elements"; nodeId: string }
  | { op: "links"; nodeId: string }
  | { op: "screenshot"; nodeId: string; fullPage?: boolean }
  | { op: "console"; nodeId: string; clear?: boolean };

interface Pending {
  resolve(value: unknown): void;
  reject(error: Error): void;
  timer: NodeJS.Timeout;
}

export class PortalBridge {
  #publish: (event: object) => void;
  #timeoutMs: number;
  #pending = new Map<string, Pending>();

  constructor(publish: (event: object) => void, timeoutMs = 30_000) {
    this.#publish = publish;
    this.#timeoutMs = timeoutMs;
  }

  /** Pede ao app para executar `op` e espera a resposta (ou desiste depois do tempo limite). */
  request(op: PortalOp): Promise<unknown> {
    if (this.#pending.size >= 32) throw new LimitError("muitos pedidos de portal em andamento");
    const requestId = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(requestId);
        reject(new LimitError("o app não respondeu ao pedido de portal (ele está aberto neste projeto?)"));
      }, this.#timeoutMs);
      timer.unref();
      this.#pending.set(requestId, { resolve, reject, timer });
      this.#publish({ v: 1, event: "portal.request", params: { requestId, ...op } });
    });
  }

  /** Resposta do app. Pedido desconhecido ou já expirado é ignorado (devolve false). */
  reply(requestId: string, ok: boolean, result: unknown, error?: string): boolean {
    const pending = this.#pending.get(requestId);
    if (!pending) return false;
    this.#pending.delete(requestId);
    clearTimeout(pending.timer);
    if (ok) pending.resolve(result);
    else pending.reject(new ValidationError(error ?? "o portal recusou o pedido")); // o texto do app chega ao CLI
    return true;
  }
}
