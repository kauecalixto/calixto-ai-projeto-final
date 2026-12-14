// Catálogo oficial de modelos do Calixto AI
// Pode ser atualizado diretamente sem alterar o código da aplicação.
export const DEFAULT_CATALOG = {
  "version": "1.0.0",
  "updatedAt": "2026-10-26",
  "description": "Catálogo oficial de modelos, agentes CLI e provedores de IA do Calixto AI. Pode ser atualizado diretamente sem alterar o código-fonte da aplicação.",
  "categories": [
    {
      "id": "cli",
      "label": "Agentes CLI",
      "description": "Agentes baseados em processos de terminal e ferramentas interativas (ProcessAdapter)"
    },
    {
      "id": "shell",
      "label": "Shell local",
      "description": "Sessões interativas nativas do Windows ConPTY (ProcessAdapter)"
    },
    {
      "id": "api-openai",
      "label": "Modelos de API — OpenAI",
      "provider": "openai",
      "description": "Modelos de linguagem e raciocínio acessados via API OpenAI (ProviderAdapter)"
    },
    {
      "id": "api-anthropic",
      "label": "Modelos de API — Anthropic",
      "provider": "anthropic",
      "description": "Modelos de raciocínio híbrido e contexto longo via API Anthropic (ProviderAdapter)"
    },
    {
      "id": "api-google",
      "label": "Modelos de API — Google Gemini",
      "provider": "google",
      "description": "Modelos multimodais e janelas massivas via API Google AI Studio / Vertex (ProviderAdapter)"
    },
    {
      "id": "api-deepseek",
      "label": "Modelos de API — DeepSeek",
      "provider": "deepseek",
      "description": "Modelos de raciocínio aberto e arquitetura MoE via API DeepSeek (ProviderAdapter)"
    },
    {
      "id": "api-xai",
      "label": "Modelos de API — xAI Grok",
      "provider": "xai",
      "description": "Modelos de raciocínio e visão via API xAI Grok (ProviderAdapter)"
    }
  ],
  "models": [
    {
      "id": "claude-code",
      "categoryId": "cli",
      "provider": "anthropic",
      "adapter": "process",
      "name": "Claude Code CLI Agent",
      "badge": "Claude CLI",
      "icon": "🤖",
      "available": true,
      "description": "Agente CLI oficial da Anthropic para execução de comandos e engenharia"
    },
    {
      "id": "opencode-agent",
      "categoryId": "cli",
      "provider": "opencode",
      "adapter": "process",
      "name": "OpenCode Multi-Agent CLI",
      "badge": "OpenCode",
      "icon": "⌘",
      "available": true,
      "description": "Agente multi-ferramentas autônomo integrado ao canvas"
    },
    {
      "id": "antigravity",
      "categoryId": "cli",
      "provider": "antigravity",
      "adapter": "process",
      "name": "Antigravity",
      "badge": "Antigravity",
      "icon": "🌌",
      "available": true,
      "description": "Agente de código do Google, executado pela CLI agy"
    },
    {
      "id": "local-shell",
      "categoryId": "shell",
      "provider": "local",
      "adapter": "process",
      "name": "Shell local (PowerShell)",
      "badge": "PowerShell",
      "icon": ">_",
      "available": true,
      "description": "Sessão direta do PowerShell no Windows"
    },
    {
      "id": "local-cmd",
      "categoryId": "shell",
      "provider": "local",
      "adapter": "process",
      "name": "Shell local (CMD)",
      "badge": "CMD",
      "icon": ">_",
      "available": true,
      "description": "Prompt de Comando nativo do Windows"
    },
    {
      "id": "gpt-6-astra",
      "categoryId": "api-openai",
      "provider": "openai",
      "adapter": "provider",
      "name": "OpenAI GPT-6 Astra",
      "badge": "GPT-6 Astra",
      "icon": "⚡",
      "available": false,
      "disabledReason": "Não lançado / modelo não disponível no catálogo oficial da OpenAI"
    },
    {
      "id": "gpt-6-sol",
      "categoryId": "api-openai",
      "provider": "openai",
      "adapter": "provider",
      "name": "OpenAI GPT-6 Sol",
      "badge": "GPT-6 Sol",
      "icon": "⚡",
      "available": false,
      "disabledReason": "Não lançado / modelo não disponível no catálogo oficial da OpenAI"
    },
    {
      "id": "gpt-6-luna",
      "categoryId": "api-openai",
      "provider": "openai",
      "adapter": "provider",
      "name": "OpenAI GPT-6 Luna",
      "badge": "GPT-6 Luna",
      "icon": "⚡",
      "available": false,
      "disabledReason": "Não lançado / modelo não disponível no catálogo oficial da OpenAI"
    },
    {
      "id": "o3-mini",
      "categoryId": "api-openai",
      "provider": "openai",
      "adapter": "provider",
      "officialId": "o3-mini",
      "name": "OpenAI o3-mini (High Reasoning)",
      "badge": "o3-mini",
      "icon": "⚡",
      "available": true,
      "contextWindow": "200k",
      "description": "Raciocínio avançado de alta performance com velocidade extrema"
    },
    {
      "id": "gpt-4.5-preview",
      "categoryId": "api-openai",
      "provider": "openai",
      "adapter": "provider",
      "officialId": "gpt-4.5-preview",
      "name": "OpenAI GPT-4.5 Preview",
      "badge": "GPT-4.5",
      "icon": "⚡",
      "available": true,
      "contextWindow": "128k",
      "description": "Fronteira da OpenAI para criatividade, algoritmos e arquitetura"
    },
    {
      "id": "o1",
      "categoryId": "api-openai",
      "provider": "openai",
      "adapter": "provider",
      "officialId": "o1",
      "name": "OpenAI o1 (Full Reasoning)",
      "badge": "o1",
      "icon": "⚡",
      "available": true,
      "contextWindow": "200k",
      "description": "Raciocínio lógico, matemático e científico profundo"
    },
    {
      "id": "gpt-4o",
      "categoryId": "api-openai",
      "provider": "openai",
      "adapter": "provider",
      "officialId": "gpt-4o",
      "name": "OpenAI GPT-4o (Omni Multimodal)",
      "badge": "GPT-4o",
      "icon": "⚡",
      "available": true,
      "contextWindow": "128k",
      "description": "Modelo emblemático multimodal da OpenAI"
    },
    {
      "id": "gpt-4o-mini",
      "categoryId": "api-openai",
      "provider": "openai",
      "adapter": "provider",
      "officialId": "gpt-4o-mini",
      "name": "OpenAI GPT-4o Mini",
      "badge": "GPT-4o Mini",
      "icon": "⚡",
      "available": true,
      "contextWindow": "128k",
      "description": "Rápido e econômico para tarefas rotineiras"
    },
    {
      "id": "claude-opus-5-5",
      "categoryId": "api-anthropic",
      "provider": "anthropic",
      "adapter": "provider",
      "name": "Claude Opus 5.5",
      "badge": "Opus 5.5",
      "icon": "🤖",
      "available": false,
      "disabledReason": "Não lançado / geração 5.5 não disponível no catálogo oficial da Anthropic"
    },
    {
      "id": "claude-sonnet-5-5",
      "categoryId": "api-anthropic",
      "provider": "anthropic",
      "adapter": "provider",
      "name": "Claude Sonnet 5.5",
      "badge": "Sonnet 5.5",
      "icon": "🤖",
      "available": false,
      "disabledReason": "Não lançado / geração 5.5 não disponível no catálogo oficial da Anthropic"
    },
    {
      "id": "claude-haiku-5-5",
      "categoryId": "api-anthropic",
      "provider": "anthropic",
      "adapter": "provider",
      "name": "Claude Haiku 5.5",
      "badge": "Haiku 5.5",
      "icon": "🤖",
      "available": false,
      "disabledReason": "Não lançado / geração 5.5 não disponível no catálogo oficial da Anthropic"
    },
    {
      "id": "claude-3-7-sonnet",
      "categoryId": "api-anthropic",
      "provider": "anthropic",
      "adapter": "provider",
      "officialId": "claude-3-7-sonnet-20250219",
      "name": "Claude 3.7 Sonnet (Hybrid Thinking)",
      "badge": "Claude 3.7",
      "icon": "🤖",
      "available": true,
      "contextWindow": "200k",
      "description": "Raciocínio híbrido avançado para engenharia e testes rigorosos"
    },
    {
      "id": "claude-3-5-sonnet",
      "categoryId": "api-anthropic",
      "provider": "anthropic",
      "adapter": "provider",
      "officialId": "claude-3-5-sonnet-20241022",
      "name": "Claude 3.5 Sonnet v2",
      "badge": "Claude 3.5",
      "icon": "🤖",
      "available": true,
      "contextWindow": "200k",
      "description": "Modelo de referência mundial para codificação e arquitetura"
    },
    {
      "id": "claude-3-5-haiku",
      "categoryId": "api-anthropic",
      "provider": "anthropic",
      "adapter": "provider",
      "officialId": "claude-3-5-haiku-20241022",
      "name": "Claude 3.5 Haiku",
      "badge": "Haiku 3.5",
      "icon": "🤖",
      "available": true,
      "contextWindow": "200k",
      "description": "Velocidade relâmpago com alto nível de precisão"
    },
    {
      "id": "claude-3-opus",
      "categoryId": "api-anthropic",
      "provider": "anthropic",
      "adapter": "provider",
      "officialId": "claude-3-opus-20240229",
      "name": "Claude 3 Opus",
      "badge": "Claude Opus",
      "icon": "🤖",
      "available": true,
      "contextWindow": "200k",
      "description": "Compreensão conceitual aprofundada para tarefas complexas"
    },
    {
      "id": "gemini-3-8-flash",
      "categoryId": "api-google",
      "provider": "google",
      "adapter": "provider",
      "name": "Google Gemini 3.8 Flash",
      "badge": "Gemini 3.8",
      "icon": "✨",
      "available": false,
      "disabledReason": "Indisponível: Restrito a preview interno / requer liberação especial de conta Google"
    },
    {
      "id": "gemini-2.5-pro",
      "categoryId": "api-google",
      "provider": "google",
      "adapter": "provider",
      "officialId": "gemini-2.5-pro",
      "name": "Google Gemini 2.5 Pro (Thinking)",
      "badge": "Gemini 2.5",
      "icon": "✨",
      "available": true,
      "contextWindow": "2M",
      "description": "Raciocínio estendido e 2 milhões de tokens de contexto"
    },
    {
      "id": "gemini-2.5-flash",
      "categoryId": "api-google",
      "provider": "google",
      "adapter": "provider",
      "officialId": "gemini-2.5-flash",
      "name": "Google Gemini 2.5 Flash",
      "badge": "Gemini 2.5F",
      "icon": "✨",
      "available": true,
      "contextWindow": "1M",
      "description": "Alta velocidade e raciocínio multimodal em grande escala"
    },
    {
      "id": "gemini-2.0-flash",
      "categoryId": "api-google",
      "provider": "google",
      "adapter": "provider",
      "officialId": "gemini-2.0-flash",
      "name": "Google Gemini 2.0 Flash",
      "badge": "Gemini 2.0",
      "icon": "✨",
      "available": true,
      "contextWindow": "1M",
      "description": "Modelo de produção geral de última geração com baixa latência"
    },
    {
      "id": "gemini-1.5-pro",
      "categoryId": "api-google",
      "provider": "google",
      "adapter": "provider",
      "officialId": "gemini-1.5-pro",
      "name": "Google Gemini 1.5 Pro",
      "badge": "Gemini 1.5",
      "icon": "✨",
      "available": true,
      "contextWindow": "2M",
      "description": "Janela longa para repositórios inteiros e documentos volumosos"
    },
    {
      "id": "deepseek-v4-pro",
      "categoryId": "api-deepseek",
      "provider": "deepseek",
      "adapter": "provider",
      "name": "DeepSeek V4 Pro",
      "badge": "DeepSeek V4",
      "icon": "🐋",
      "available": false,
      "disabledReason": "Não lançado / indisponível na API oficial da DeepSeek"
    },
    {
      "id": "deepseek-v4-1-flash",
      "categoryId": "api-deepseek",
      "provider": "deepseek",
      "adapter": "provider",
      "name": "DeepSeek V4.1 Flash",
      "badge": "DeepSeek V4.1",
      "icon": "🐋",
      "available": false,
      "disabledReason": "Não lançado / indisponível na API oficial da DeepSeek"
    },
    {
      "id": "deepseek-r1",
      "categoryId": "api-deepseek",
      "provider": "deepseek",
      "adapter": "provider",
      "officialId": "deepseek-reasoner",
      "name": "DeepSeek R1 (Full Reasoning 671B)",
      "badge": "DeepSeek R1",
      "icon": "🐋",
      "available": true,
      "contextWindow": "64k",
      "description": "Raciocínio lógico e matemático profundo de pesos abertos"
    },
    {
      "id": "deepseek-v3",
      "categoryId": "api-deepseek",
      "provider": "deepseek",
      "adapter": "provider",
      "officialId": "deepseek-chat",
      "name": "DeepSeek V3 (MoE Generalist)",
      "badge": "DeepSeek V3",
      "icon": "🐋",
      "available": true,
      "contextWindow": "64k",
      "description": "Arquitetura MoE avançada para código e conversação de alto nível"
    },
    {
      "id": "grok-2-1212",
      "categoryId": "api-xai",
      "provider": "xai",
      "adapter": "provider",
      "officialId": "grok-2-1212",
      "name": "xAI Grok 2 (1212)",
      "badge": "Grok 2",
      "icon": "🚀",
      "available": true,
      "contextWindow": "128k",
      "description": "Modelo de fronteira da xAI para raciocínio, lógica e código"
    },
    {
      "id": "grok-2-vision-1212",
      "categoryId": "api-xai",
      "provider": "xai",
      "adapter": "provider",
      "officialId": "grok-2-vision-1212",
      "name": "xAI Grok 2 Vision",
      "badge": "Grok 2 Vision",
      "icon": "🚀",
      "available": true,
      "contextWindow": "32k",
      "description": "Compreensão multimodal e raciocínio visual avançado"
    },
    {
      "id": "grok-beta",
      "categoryId": "api-xai",
      "provider": "xai",
      "adapter": "provider",
      "officialId": "grok-beta",
      "name": "xAI Grok Beta",
      "badge": "Grok Beta",
      "icon": "🚀",
      "available": true,
      "contextWindow": "128k",
      "description": "Acesso antecipado a novas capacidades experimentais da xAI"
    }
  ]
}
;
export default DEFAULT_CATALOG;
