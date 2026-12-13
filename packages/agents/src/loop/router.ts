import type { ModelClient, ModelReply, ModelRequest } from "./types.ts";

export interface RotationEntry {
  readonly client: ModelClient;
  /** Quanto tempo este modelo fica de molho depois de estourar a cota (ms). */
  readonly cooldownMs?: number;
}

export class AllModelsExhaustedError extends Error {
  readonly causes: readonly string[];
  constructor(causes: readonly string[]) {
    super(`nenhum modelo disponível: ${causes.join(" | ")}`);
    this.causes = causes;
  }
}

/** Erro que justifica trocar de modelo: cota/limite de taxa (429) ou falha do servidor. Erro de requisição (4xx) não. */
export function isRotatable(err: unknown): boolean {
  const e = err as { status?: number; message?: string } | null;
  const status = typeof e?.status === "number" ? e.status : 0;
  if (status === 429 || status >= 500) return true;
  return /rate.?limit|quota|exceeded|overloaded|econnreset|etimedout|fetch failed/i.test(e?.message ?? "");
}

/**
 * Rodízio entre modelos (ex.: vários Gemini gratuitos e, por último, Groq): usa o primeiro que não está de molho;
 * se a cota acabar, joga a MESMA conversa no próximo e deixa o anterior esfriar até a cota voltar.
 * O histórico é neutro de provedor, então a coesão da conversa se mantém na troca.
 */
export class RotatingModelClient implements ModelClient {
  readonly #entries: readonly RotationEntry[];
  readonly #cooldownUntil = new Map<ModelClient, number>();
  readonly #now: () => number;
  #lastUsed = "";

  constructor(entries: readonly RotationEntry[], now: () => number = Date.now) {
    if (entries.length === 0) throw new Error("o rodízio precisa de pelo menos um modelo");
    this.#entries = entries;
    this.#now = now;
  }

  get id(): string {
    return this.#lastUsed || this.#entries[0]!.client.id;
  }

  async chat(request: ModelRequest): Promise<ModelReply> {
    const causes: string[] = [];
    for (const entry of this.#entries) {
      if (request.signal?.aborted) throw new Error("cancelado");
      const until = this.#cooldownUntil.get(entry.client) ?? 0;
      if (until > this.#now()) {
        causes.push(`${entry.client.id}: de molho`);
        continue;
      }
      try {
        const reply = await entry.client.chat(request);
        this.#lastUsed = entry.client.id;
        return reply;
      } catch (err) {
        if (request.signal?.aborted) throw err; // cancelar nao e falha do modelo: nao gasta o proximo
        if (!isRotatable(err)) throw err;
        this.#cooldownUntil.set(entry.client, this.#now() + (entry.cooldownMs ?? 60_000));
        causes.push(`${entry.client.id}: ${(err as Error).message.slice(0, 120)}`);
      }
    }
    throw new AllModelsExhaustedError(causes);
  }
}
