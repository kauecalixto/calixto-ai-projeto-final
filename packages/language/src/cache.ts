import { createHash } from "node:crypto";

/**
 * Cache de traduções só em memória (nunca vai para o disco: o texto pode ser privado).
 * A chave é um hash; o texto original não fica como chave legível.
 */
export class TranslationCache {
  private readonly map = new Map<string, string>();
  private hits = 0;
  private misses = 0;
  private readonly max: number;

  constructor(maxEntries = 500) {
    this.max = Math.max(1, Math.floor(maxEntries));
  }

  static key(from: string, to: string, providerId: string, text: string): string {
    return createHash("sha256").update(`${from}\u0000${to}\u0000${providerId}\u0000${text}`).digest("hex");
  }

  get(key: string): string | undefined {
    const v = this.map.get(key);
    if (v === undefined) {
      this.misses++;
      return undefined;
    }
    this.hits++;
    // LRU: reinsere no fim
    this.map.delete(key);
    this.map.set(key, v);
    return v;
  }

  set(key: string, value: string): void {
    if (this.map.has(key)) this.map.delete(key);
    this.map.set(key, value);
    while (this.map.size > this.max) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.map.delete(oldest);
    }
  }

  clear(): void {
    this.map.clear();
  }

  stats(): { size: number; hits: number; misses: number; hitRate: number } {
    const total = this.hits + this.misses;
    return { size: this.map.size, hits: this.hits, misses: this.misses, hitRate: total === 0 ? 0 : this.hits / total };
  }
}
