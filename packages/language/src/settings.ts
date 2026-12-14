import { isLang, type Lang } from "./types.ts";
import { isLoopbackUrl } from "./providers/openai-compatible.ts";

/** Três idiomas independentes: interface, usuário e (por agente) o idioma em que o agente trabalha. */
export type AgentLang = Lang | "original";

export type ProviderChoice = "none" | "lmstudio" | "openai-compatible" | "nvidia" | "groq" | "google";

/**
 * Provedores de nuvem prontos (NVIDIA, Groq e Google/Gemini, todos com API compatível com OpenAI). O endereço é FIXO por
 * provedor (nunca vem da tela, para o texto do usuário não ser enviado a um endereço escolhido por engano ou por um arquivo
 * adulterado) e a chave sai do cofre de contas do daemon. O modelo padrão pode ser trocado pelo usuário.
 */
export const CLOUD_PROVIDER_PRESETS: Readonly<Record<"nvidia" | "groq" | "google", { readonly baseUrl: string; readonly model: string }>> = {
  nvidia: { baseUrl: "https://integrate.api.nvidia.com/v1", model: "nvidia/nemotron-3.5-lightning-30b-a3b" },
  groq: { baseUrl: "https://api.groq.com/openai/v1", model: "llama-3.1-8b-instant" },
  google: { baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-2.0-flash" },
};
export const isCloudProvider = (kind: unknown): kind is keyof typeof CLOUD_PROVIDER_PRESETS =>
  kind === "nvidia" || kind === "groq" || kind === "google";

export interface LanguageSettings {
  readonly version: 1;
  /** Tradução ligada. Desligada por padrão: o comportamento atual do app não muda até o usuário ativar. */
  readonly enabled: boolean;
  /** Otimização de tokens (normalizar e comprimir). Independente da tradução. */
  readonly optimize: boolean;
  /** Interface Language. */
  readonly interfaceLang: Lang;
  /** User Language. */
  readonly userLang: Lang;
  /** Agent Language padrão. "original" = não traduzir. */
  readonly defaultAgentLang: AgentLang;
  /** Agent Language por agente (chave = nome do agente). */
  readonly agentLangs: Readonly<Record<string, AgentLang>>;
  readonly provider: {
    readonly kind: ProviderChoice;
    readonly baseUrl: string;
    readonly model: string;
    /** Autoriza enviar o texto (já mascarado) a um serviço fora da máquina. Desligado por padrão. */
    readonly allowExternal: boolean;
  };
  /** Projeto privado: nunca usa provedor externo, mesmo autorizado. */
  readonly privateProject: boolean;
  /** Mostrar o texto original junto da tradução. */
  readonly showOriginal: boolean;
  /** Termos do projeto que não podem ser traduzidos (somam-se aos do Calixto). */
  readonly glossary: readonly string[];
  readonly tokenBudget: { readonly perAgent: number; readonly policy: "warn" | "block" };
  readonly usdPerMillion: number;
  /**
   * Verificação por tradução de volta (confere que o modelo traduziu em vez de obedecer uma ordem escondida):
   * "suspicious" = só quando o texto parece tentar mudar as instruções do tradutor; "always" = sempre (dobra as chamadas).
   */
  readonly verifyTranslation: "off" | "suspicious" | "always";
}

export const DEFAULT_LANGUAGE_SETTINGS: LanguageSettings = {
  version: 1,
  enabled: false,
  optimize: false,
  interfaceLang: "pt",
  userLang: "pt",
  defaultAgentLang: "en",
  agentLangs: {},
  provider: { kind: "none", baseUrl: "", model: "", allowExternal: false },
  privateProject: false,
  showOriginal: true,
  glossary: [],
  tokenBudget: { perAgent: 0, policy: "warn" },
  usdPerMillion: 0,
  verifyTranslation: "suspicious",
};

const MAX_AGENT_ENTRIES = 100;
const MAX_GLOSSARY = 200;

const bool = (v: unknown, d: boolean): boolean => (typeof v === "boolean" ? v : d);
const lang = (v: unknown, d: Lang): Lang => (isLang(v) ? v : d);
const agentLang = (v: unknown, d: AgentLang): AgentLang => (v === "original" ? "original" : isLang(v) ? v : d);
const num = (v: unknown, min: number, max: number, d: number): number =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : d;
const cleanStr = (v: unknown, max: number): string =>
  typeof v === "string" && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v) ? v.trim() : "";

/** Valores inválidos (arquivo editado à mão, versão antiga) voltam ao padrão em vez de quebrar o app. */
export function sanitizeLanguageSettings(raw: unknown, base: LanguageSettings = DEFAULT_LANGUAGE_SETTINGS): LanguageSettings {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const rp = r.provider && typeof r.provider === "object" ? (r.provider as Record<string, unknown>) : {};

  const agentLangs: Record<string, AgentLang> = {};
  const rawAgents = r.agentLangs && typeof r.agentLangs === "object" && !Array.isArray(r.agentLangs) ? (r.agentLangs as Record<string, unknown>) : null;
  if (rawAgents) {
    for (const [name, v] of Object.entries(rawAgents)) {
      if (Object.keys(agentLangs).length >= MAX_AGENT_ENTRIES) break;
      const n = cleanStr(name, 64);
      if (!n || n === "__proto__" || n === "constructor" || n === "prototype") continue;
      if (v === "original" || isLang(v)) agentLangs[n] = v;
    }
  } else if (r.agentLangs === undefined) {
    Object.assign(agentLangs, base.agentLangs);
  }

  const glossary: string[] = [];
  const rawGlossary = Array.isArray(r.glossary) ? r.glossary : r.glossary === undefined ? base.glossary : [];
  for (const t of rawGlossary) {
    const s = cleanStr(t, 100);
    if (s && !glossary.includes(s) && glossary.length < MAX_GLOSSARY) glossary.push(s);
  }

  let kind: ProviderChoice = ["none", "lmstudio", "openai-compatible", "nvidia", "groq", "google"].includes(rp.kind as string) ? (rp.kind as ProviderChoice) : base.provider.kind;
  let baseUrl = rp.baseUrl === undefined ? base.provider.baseUrl : cleanStr(rp.baseUrl, 200);
  if (baseUrl && !/^https?:\/\//i.test(baseUrl)) baseUrl = "";
  // LM Studio é sempre local: um endereço que não é da própria máquina desliga o provedor em vez de enviar texto para a rede
  if (kind === "lmstudio") {
    if (!baseUrl) baseUrl = "http://127.0.0.1:1234/v1";
    if (!isLoopbackUrl(baseUrl)) kind = "none";
  }
  // Provedor escolhido mas ainda sem endereço/modelo é guardado assim mesmo (o usuário preenche em seguida);
  // quem decide se está pronto para uso é o serviço, que só o ativa quando estiver completo.
  let model = rp.model === undefined ? base.provider.model : cleanStr(rp.model, 100);
  if (isCloudProvider(kind)) {
    const preset = CLOUD_PROVIDER_PRESETS[kind];
    baseUrl = preset.baseUrl; // fixo: ignora qualquer endereço que tenha vindo da tela ou de um arquivo editado
    // trocar de provedor não pode herdar o modelo do anterior (ex.: um modelo da NVIDIA enviado ao Groq)
    if (!model || (base.provider.kind !== kind && rp.model === undefined)) model = preset.model;
  }

  const tb = r.tokenBudget && typeof r.tokenBudget === "object" ? (r.tokenBudget as Record<string, unknown>) : {};
  return {
    version: 1,
    enabled: bool(r.enabled, base.enabled),
    optimize: bool(r.optimize, base.optimize),
    interfaceLang: lang(r.interfaceLang, base.interfaceLang),
    userLang: lang(r.userLang, base.userLang),
    defaultAgentLang: agentLang(r.defaultAgentLang, base.defaultAgentLang),
    agentLangs,
    provider: { kind, baseUrl, model, allowExternal: bool(rp.allowExternal, base.provider.allowExternal) },
    privateProject: bool(r.privateProject, base.privateProject),
    showOriginal: bool(r.showOriginal, base.showOriginal),
    glossary,
    tokenBudget: {
      perAgent: Math.floor(num(tb.perAgent, 0, 100_000_000, base.tokenBudget.perAgent)),
      policy: tb.policy === "block" ? "block" : tb.policy === "warn" ? "warn" : base.tokenBudget.policy,
    },
    usdPerMillion: num(r.usdPerMillion, 0, 10_000, base.usdPerMillion),
    verifyTranslation: ["off", "suspicious", "always"].includes(r.verifyTranslation as string)
      ? (r.verifyTranslation as "off" | "suspicious" | "always")
      : base.verifyTranslation,
  };
}

const SHELL_RE = /^(?:shell|powershell|pwsh|cmd|bash|zsh|sh|terminal)(?:[-_ ].*)?$/i;

/** Idioma de trabalho de um agente: o escolhido para ele, senão o padrão; shells nunca são traduzidos. */
export function agentLangFor(s: LanguageSettings, agentName: string, model?: string): AgentLang {
  const own = Object.hasOwn(s.agentLangs, agentName) ? s.agentLangs[agentName] : undefined;
  if (own) return own;
  if (model && SHELL_RE.test(model.trim())) return "original";
  return s.defaultAgentLang;
}

/** Idioma inicial a partir da lista do navegador/sistema (navigator.languages). Cai em inglês. */
export function detectInitialLang(tags: readonly unknown[]): Lang {
  for (const t of tags) {
    if (typeof t !== "string") continue;
    const base = t.trim().toLowerCase().split(/[-_]/)[0] ?? "";
    if (isLang(base)) return base;
  }
  return "en";
}
