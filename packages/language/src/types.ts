/** Idiomas que o motor reconhece. Código curto = idioma; o locale completo (pt-BR...) é só da interface. */
export const LANGUAGES = ["pt", "en", "es", "fr", "de", "ja", "zh", "it"] as const;
export type Lang = (typeof LANGUAGES)[number];
export type DetectedLang = Lang | "und";

export const LOCALE_OF: Readonly<Record<Lang, string>> = {
  pt: "pt-BR",
  en: "en-US",
  es: "es-ES",
  fr: "fr-FR",
  de: "de-DE",
  ja: "ja-JP",
  zh: "zh-CN",
  it: "it-IT",
};

export const LANG_NAME: Readonly<Record<Lang, string>> = {
  pt: "Português (Brasil)",
  en: "English",
  es: "Español",
  fr: "Français",
  de: "Deutsch",
  ja: "日本語",
  zh: "简体中文",
  it: "Italiano",
};

export function isLang(x: unknown): x is Lang {
  return typeof x === "string" && (LANGUAGES as readonly string[]).includes(x);
}

/** "pt-BR", "pt_br", "PT" → "pt"; desconhecido → null. */
export function langOfLocale(tag: unknown): Lang | null {
  if (typeof tag !== "string") return null;
  const base = tag.trim().toLowerCase().split(/[-_]/)[0] ?? "";
  return isLang(base) ? base : null;
}
