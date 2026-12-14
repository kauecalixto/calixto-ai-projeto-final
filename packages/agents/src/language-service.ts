import { getLanguageSettingsJson, setLanguageSettingsJson, type Context } from "@calixto/core";
import {
  DEFAULT_GLOSSARY_TERMS, LanguageEngine, OpenAiCompatibleProvider, agentLangFor, isCloudProvider, isLoopbackUrl, lmStudioProvider,
  sanitizeLanguageSettings, type Lang, type LanguageSettings, type PipelineResult,
} from "@calixto/language";

/**
 * Quem sabe achar a chave de um provedor de nuvem (NVIDIA, Groq, Google). O daemon liga isso ao cofre de contas
 * (o mesmo que o Assistente usa); sem isso o serviço cai na variável de ambiente do provedor.
 */
export type KeyResolver = (ctx: Context, provider: string) => string | null;
let keyResolver: KeyResolver = (_ctx, provider) => process.env[`${provider.toUpperCase()}_API_KEY`] ?? null;
export function setLanguageKeyResolver(fn: KeyResolver): void {
  keyResolver = fn;
}

export interface AgentRef {
  readonly name: string;
  readonly model?: string | undefined;
}

/**
 * Liga o Calixto Language Engine ao daemon: lê as configurações do banco a cada uso (mudou na tela, vale na hora),
 * registra os provedores certos e aplica glossário e orçamento. Um serviço por banco (Context).
 * A chave de um serviço externo nunca é gravada nas configurações: vem da variável CALIXTO_LANGUAGE_API_KEY (API genérica) ou,
 * para NVIDIA, Groq e Google, do cofre de contas criptografado.
 */
export class LanguageService {
  readonly engine = new LanguageEngine();
  readonly #ctx: Context;
  #configKey = "";
  #projectTerms: string[] = [];

  constructor(ctx: Context) {
    this.#ctx = ctx;
  }

  settings(): LanguageSettings {
    const raw = getLanguageSettingsJson(this.#ctx);
    let parsed: unknown = null;
    if (raw) {
      try {
        parsed = JSON.parse(raw);
      } catch {
        parsed = null; // linha corrompida: volta ao padrão em vez de derrubar o app
      }
    }
    return sanitizeLanguageSettings(parsed);
  }

  setSettings(patch: unknown): LanguageSettings {
    const next = sanitizeLanguageSettings(patch, this.settings());
    setLanguageSettingsJson(this.#ctx, JSON.stringify(next));
    return next;
  }

  #configure(s: LanguageSettings): void {
    const cloudKey = isCloudProvider(s.provider.kind) ? keyResolver(this.#ctx, s.provider.kind) : null;
    const key = JSON.stringify([s.provider, s.glossary, cloudKey]); // trocar a chave no cofre reconfigura o provedor
    if (key === this.#configKey) return;
    this.#configKey = key;
    const reg = this.engine.registry;
    reg.unregister("lmstudio");
    reg.unregister("api");
    try {
      // incompleto (sem modelo ou sem endereço): fica desativado até o usuário terminar de preencher
      if ((s.provider.kind === "lmstudio" || s.provider.kind === "openai-compatible") && (!s.provider.model || !s.provider.baseUrl)) {
        // nada a registrar
      } else if (isCloudProvider(s.provider.kind)) {
        // sem chave no cofre o provedor fica desligado (a tabela de frases segue); nunca manda texto sem credencial
        if (cloudKey) {
          // O ambiente do daemon (nunca a tela) pode apontar para outro servidor, por exemplo um local em testes.
          const override = process.env[`CALIXTO_${s.provider.kind.toUpperCase()}_BASE_URL`];
          const baseUrl = override && /^https?:\/\//.test(override) ? override : s.provider.baseUrl;
          // Os modelos da NVIDIA "pensam" antes de responder (de 2 a 20 s e mais de mil tokens por frase). Tradução não precisa
          // disso: com o raciocínio desligado a mesma frase leva menos de 1 s.
          const extraBody = s.provider.kind === "nvidia" ? { chat_template_kwargs: { enable_thinking: false } } : undefined;
          reg.register(new OpenAiCompatibleProvider({ id: "api", kind: "external", baseUrl, model: s.provider.model, apiKey: cloudKey, ...(extraBody ? { extraBody } : {}) }));
        }
      } else if (s.provider.kind === "lmstudio") {
        reg.register(lmStudioProvider({ model: s.provider.model, baseUrl: s.provider.baseUrl }));
      } else if (s.provider.kind === "openai-compatible") {
        const apiKey = process.env.CALIXTO_LANGUAGE_API_KEY;
        reg.register(
          new OpenAiCompatibleProvider({
            id: "api",
            kind: isLoopbackUrl(s.provider.baseUrl) ? "local" : "external",
            baseUrl: s.provider.baseUrl,
            model: s.provider.model,
            ...(apiKey ? { apiKey } : {}),
          }),
        );
      }
    } catch {
      // configuração inválida: fica só a tabela de frases, o app segue
    }
    for (const t of this.#projectTerms) if (!DEFAULT_GLOSSARY_TERMS.includes(t)) this.engine.glossary.remove(t);
    this.#projectTerms = [...s.glossary];
    for (const t of s.glossary) this.engine.glossary.add(t);
  }

  #order(s: LanguageSettings): readonly string[] | undefined {
    return s.provider.kind === "lmstudio" ? ["lmstudio"] : s.provider.kind === "openai-compatible" || isCloudProvider(s.provider.kind) ? ["api"] : undefined;
  }

  /** null = o recurso está desligado: o chamador segue com o texto original, como sempre foi. */
  async outbound(text: string, agent: AgentRef | undefined): Promise<PipelineResult | null> {
    const s = this.settings();
    if (!s.enabled && !s.optimize) return null;
    // sem agente (terminal comum, shell): o texto é de um programa, nunca é traduzido nem otimizado
    if (!agent) return null;
    this.#configure(s);
    const name = agent?.name ?? "";
    const scope = s.tokenBudget.perAgent > 0 && name ? `agent:${name}` : undefined;
    if (scope) this.engine.budget.set(scope, s.tokenBudget.perAgent, s.tokenBudget.policy);
    const order = this.#order(s);
    return this.engine.prepareOutbound(text, {
      userLang: s.userLang,
      agentLang: agentLangFor(s, name, agent?.model),
      translate: s.enabled,
      optimize: s.optimize,
      verify: s.verifyTranslation,
      allowExternal: s.provider.allowExternal,
      privateProject: s.privateProject,
      ...(agent?.model ? { model: agent.model } : {}),
      ...(scope ? { scope } : {}),
      ...(order ? { providerOrder: order } : {}),
      ...(s.usdPerMillion > 0 ? { usdPerMillion: s.usdPerMillion } : {}),
    });
  }

  async inbound(text: string, agent: AgentRef | undefined): Promise<PipelineResult | null> {
    const s = this.settings();
    if (!s.enabled || !agent) return null;
    this.#configure(s);
    const order = this.#order(s);
    return this.engine.processInbound(text, {
      userLang: s.userLang,
      agentLang: agentLangFor(s, agent.name, agent.model),
      translate: true,
      verify: s.verifyTranslation,
      allowExternal: s.provider.allowExternal,
      privateProject: s.privateProject,
      ...(agent?.model ? { model: agent.model } : {}),
      ...(order ? { providerOrder: order } : {}),
    });
  }

  /**
   * Texto que um agente deve receber de uma instrução do Calixto/usuário (atribuição de responsabilidade etc.).
   * Nunca bloqueia: desligado, sem agente, orçamento estourado ou qualquer falha devolvem o texto original.
   */
  async instruction(text: string, agent: AgentRef | undefined): Promise<string> {
    try {
      const r = await this.outbound(text, agent);
      return r && r.budget?.allowed !== false ? r.text : text;
    } catch {
      return text;
    }
  }

  /**
   * Resultado de um agente entregue a OUTRO agente (aviso de relatório ao orquestrador): traduz do idioma de trabalho
   * de quem produziu para o de quem recebe. Só quando a tradução está ligada e os dois são agentes com idioma definido.
   */
  async relay(text: string, from: AgentRef | undefined, to: AgentRef | undefined): Promise<{ text: string; translated: boolean }> {
    const s = this.settings();
    if (!s.enabled || !from || !to || !text) return { text, translated: false };
    const fromLang = agentLangFor(s, from.name, from.model);
    const toLang = agentLangFor(s, to.name, to.model);
    if (fromLang === "original" || toLang === "original" || fromLang === toLang) return { text, translated: false };
    try {
      this.#configure(s);
      const order = this.#order(s);
      const r = await this.engine.processInbound(text, {
        userLang: toLang,
        agentLang: fromLang,
        translate: true,
        verify: s.verifyTranslation,
        allowExternal: s.provider.allowExternal,
        privateProject: s.privateProject,
        ...(order ? { providerOrder: order } : {}),
      });
      return r.translated ? { text: r.text, translated: true } : { text, translated: false };
    } catch {
      return { text, translated: false };
    }
  }

  /** Idioma em que o aviso do Calixto deve ser escrito para este agente; null = como sempre foi (português). */
  noticeLang(to: AgentRef | undefined): Lang | null {
    const s = this.settings();
    if (!s.enabled || !to) return null;
    const l = agentLangFor(s, to.name, to.model);
    return l === "original" ? null : l;
  }

  /** Para a tela de pré-visualização: roda o pipeline sem enviar nada a terminal algum. */
  async preview(text: string, direction: "outbound" | "inbound", agent: AgentRef | undefined): Promise<PipelineResult> {
    const s = this.settings();
    this.#configure(s);
    const order = this.#order(s);
    const common = { verify: s.verifyTranslation, allowExternal: s.provider.allowExternal, privateProject: s.privateProject, ...(order ? { providerOrder: order } : {}) };
    if (direction === "inbound") {
      return this.engine.processInbound(text, { userLang: s.userLang, agentLang: agentLangFor(s, agent?.name ?? "", agent?.model), translate: true, ...common });
    }
    return this.engine.prepareOutbound(text, {
      userLang: s.userLang,
      agentLang: agentLangFor(s, agent?.name ?? "", agent?.model),
      translate: true,
      optimize: s.optimize,
      ...common,
    });
  }
}

const services = new WeakMap<Context, LanguageService>();

export function languageFor(ctx: Context): LanguageService {
  let s = services.get(ctx);
  if (!s) {
    s = new LanguageService(ctx);
    services.set(ctx, s);
  }
  return s;
}
