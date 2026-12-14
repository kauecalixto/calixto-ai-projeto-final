import type { Lang, DetectedLang } from "./types.ts";

/** local = roda nesta máquina; external = o texto sai da máquina; deterministic = tabela, sem modelo. */
export type ProviderKind = "local" | "external" | "deterministic";

export interface TranslateRequest {
  /** Texto JÁ protegido: segredos, código e caminhos são marcadores ⟦n⟧ que o provedor deve devolver iguais. */
  readonly text: string;
  readonly from: DetectedLang;
  readonly to: Lang;
  /** Termos que não podem ser traduzidos (já viram marcadores, mas o provedor também é avisado). */
  readonly glossary: readonly string[];
  readonly signal?: AbortSignal;
}

export interface TranslateResult {
  readonly text: string;
  /** tokens gastos pelo provedor só para traduzir, quando ele informa. */
  readonly tokensUsed?: number;
}

export interface TranslationProvider {
  readonly id: string;
  readonly kind: ProviderKind;
  supports(from: DetectedLang, to: Lang): boolean;
  available(): Promise<boolean>;
  translate(req: TranslateRequest): Promise<TranslateResult>;
}

export class NotSupportedError extends Error {
  constructor(message = "not supported") {
    super(message);
    this.name = "NotSupportedError";
  }
}

export class NoProviderError extends Error {
  readonly attempts: readonly ProviderAttempt[];
  constructor(attempts: readonly ProviderAttempt[]) {
    super("no translation provider could handle the request");
    this.name = "NoProviderError";
    this.attempts = attempts;
  }
}

export interface ProviderAttempt {
  readonly providerId: string;
  readonly outcome: "ok" | "skipped-external" | "unsupported" | "unavailable" | "error" | "timeout";
}

export interface ProviderPolicy {
  /** Ordem de preferência (ids). Provedores fora da lista vêm depois, na ordem de registro. */
  readonly order?: readonly string[];
  /** Sem isso, nenhum provedor "external" é usado. */
  readonly allowExternal: boolean;
  readonly timeoutMs?: number;
}

export interface ProviderSuccess {
  readonly result: TranslateResult;
  readonly providerId: string;
  readonly kind: ProviderKind;
  readonly attempts: readonly ProviderAttempt[];
}

const KIND_RANK: Readonly<Record<ProviderKind, number>> = { deterministic: 0, local: 1, external: 2 };

export class ProviderRegistry {
  private readonly providers: TranslationProvider[] = [];

  register(p: TranslationProvider): void {
    if (!p.id) throw new Error("provider id must not be empty");
    const i = this.providers.findIndex((x) => x.id === p.id);
    if (i >= 0) this.providers[i] = p;
    else this.providers.push(p);
  }

  unregister(id: string): void {
    const i = this.providers.findIndex((p) => p.id === id);
    if (i >= 0) this.providers.splice(i, 1);
  }

  list(): readonly TranslationProvider[] {
    return [...this.providers];
  }

  get(id: string): TranslationProvider | undefined {
    return this.providers.find((p) => p.id === id);
  }

  /** Ordem de tentativa: a escolhida pelo usuário; o resto por privacidade (tabela, local, externo). */
  ordered(policy: ProviderPolicy): TranslationProvider[] {
    const rank = (p: TranslationProvider): number => {
      const i = policy.order?.indexOf(p.id) ?? -1;
      return i >= 0 ? i : 1000 + KIND_RANK[p.kind] * 100 + this.providers.indexOf(p);
    };
    return [...this.providers].sort((a, b) => rank(a) - rank(b));
  }

  /** Tenta um provedor por vez até um funcionar. Nunca usa "external" sem autorização. */
  async translate(req: Omit<TranslateRequest, "signal">, policy: ProviderPolicy): Promise<ProviderSuccess> {
    const attempts: ProviderAttempt[] = [];
    const timeoutMs = policy.timeoutMs ?? 30_000;
    for (const p of this.ordered(policy)) {
      if (p.kind === "external" && !policy.allowExternal) {
        attempts.push({ providerId: p.id, outcome: "skipped-external" });
        continue;
      }
      if (!p.supports(req.from, req.to)) {
        attempts.push({ providerId: p.id, outcome: "unsupported" });
        continue;
      }
      try {
        if (!(await withTimeout(p.available(), Math.min(timeoutMs, 3000)))) {
          attempts.push({ providerId: p.id, outcome: "unavailable" });
          continue;
        }
        const signal = AbortSignal.timeout(timeoutMs);
        const result = await withTimeout(p.translate({ ...req, signal }), timeoutMs);
        attempts.push({ providerId: p.id, outcome: "ok" });
        return { result, providerId: p.id, kind: p.kind, attempts };
      } catch (e) {
        if (e instanceof NotSupportedError) attempts.push({ providerId: p.id, outcome: "unsupported" });
        else if (e instanceof TimeoutError) attempts.push({ providerId: p.id, outcome: "timeout" });
        else attempts.push({ providerId: p.id, outcome: "error" });
      }
    }
    throw new NoProviderError(attempts);
  }
}

class TimeoutError extends Error {}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new TimeoutError("timeout")), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(t);
        reject(e instanceof Error ? e : new Error("provider error"));
      },
    );
  });
}
