/**
 * Orçamento de tokens por escopo (agente ou sessão). Por padrão só AVISA: bloquear um agente por causa de
 * uma estimativa seria pior do que gastar um pouco mais. O bloqueio é opcional e explícito.
 */
export type BudgetPolicy = "warn" | "block";

export interface BudgetState {
  readonly limit: number;
  readonly spent: number;
  readonly remaining: number;
  readonly policy: BudgetPolicy;
}

export interface BudgetCheck {
  readonly allowed: boolean;
  readonly warn: boolean;
  readonly remaining: number;
}

interface Entry {
  limit: number;
  spent: number;
  policy: BudgetPolicy;
}

export class TokenBudget {
  private readonly scopes = new Map<string, Entry>();

  /** limit <= 0 ou não finito remove o limite do escopo. */
  set(scope: string, limit: number, policy: BudgetPolicy = "warn"): void {
    if (!scope) throw new Error("scope must not be empty");
    if (!Number.isFinite(limit) || limit <= 0) {
      this.scopes.delete(scope);
      return;
    }
    const prev = this.scopes.get(scope);
    this.scopes.set(scope, { limit: Math.floor(limit), spent: prev?.spent ?? 0, policy });
  }

  check(scope: string, tokens: number): BudgetCheck {
    const e = this.scopes.get(scope);
    if (!e) return { allowed: true, warn: false, remaining: Number.POSITIVE_INFINITY };
    const remaining = e.limit - e.spent;
    const over = tokens > remaining;
    return { allowed: !(over && e.policy === "block"), warn: over || e.spent + tokens > e.limit * 0.8, remaining };
  }

  record(scope: string, tokens: number): void {
    const e = this.scopes.get(scope);
    if (!e || !Number.isFinite(tokens) || tokens <= 0) return;
    e.spent += Math.ceil(tokens);
  }

  reset(scope: string): void {
    const e = this.scopes.get(scope);
    if (e) e.spent = 0;
  }

  state(scope: string): BudgetState | null {
    const e = this.scopes.get(scope);
    return e ? { limit: e.limit, spent: e.spent, remaining: Math.max(0, e.limit - e.spent), policy: e.policy } : null;
  }
}
