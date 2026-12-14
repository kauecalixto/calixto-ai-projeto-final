// Escolha do idioma do instalador a partir do idioma do WINDOWS (não do que está configurado dentro do Calixto AI).
// Sem rede: as traduções são arquivos locais (renderer/installer/locales/<código>.js). Para acrescentar um idioma basta
// colocar um arquivo novo nessa pasta (e o equivalente em scripts/installer/locales/): a lista de idiomas disponíveis vem da pasta.
// Sintaxe apagável do TypeScript, imports com .ts.
import { readdirSync } from "node:fs";

export const FALLBACK_LANG = "en";

/** Idiomas disponíveis = arquivos `<código>.js` da pasta de traduções. */
export function availableLangs(localesDir: string): string[] {
  try {
    return readdirSync(localesDir)
      .filter((f) => /^[a-z]{2,3}(-[A-Za-z0-9]+)?\.js$/.test(f))
      .map((f) => f.slice(0, -3))
      .sort();
  } catch {
    return [FALLBACK_LANG];
  }
}

/**
 * Converte uma etiqueta de idioma do Windows (BCP 47: "pt-BR", "zh-Hans-CN", "es-MX"...) em um idioma disponível, ou null.
 * Regras: tenta a etiqueta completa, depois o idioma sem região. Chinês tradicional (zh-TW, zh-HK, zh-MO, zh-Hant) NÃO usa a
 * tradução em chinês simplificado: só casa se existir um arquivo próprio (zh-Hant).
 */
export function matchLang(tag: string, available: readonly string[]): string | null {
  const t = tag.trim().replace(/_/g, "-");
  if (!t) return null;
  const lower = t.toLowerCase();
  const have = new Map(available.map((a) => [a.toLowerCase(), a]));
  const primary = lower.split("-")[0]!;
  if (primary === "zh") {
    const traditional = /(^|-)(hant|tw|hk|mo)(-|$)/.test(lower);
    if (traditional) return have.get("zh-hant") ?? null;
    return have.get("zh-hans") ?? have.get("zh") ?? null;
  }
  return have.get(lower) ?? have.get(primary) ?? null;
}

/**
 * Idioma do instalador: 1) pedido explícito (`/LANG=xx`, `--lang`, `CALIXTO_SETUP_LANG`: suporte e testes);
 * 2) idiomas de exibição do Windows, na ordem de preferência; 3) inglês.
 */
export function detectLang(preferred: readonly string[], available: readonly string[], explicit = ""): string {
  const fallback = available.includes(FALLBACK_LANG) ? FALLBACK_LANG : (available[0] ?? FALLBACK_LANG);
  if (explicit) {
    const m = matchLang(explicit, available);
    if (m) return m;
  }
  for (const tag of preferred) {
    const m = matchLang(tag, available);
    if (m) return m;
  }
  return fallback;
}
