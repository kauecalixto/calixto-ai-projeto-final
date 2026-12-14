import { z } from "zod";

export const agentPresetSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(100),
  description: z.string(),
  executable: z.string().min(1),
  args: z.array(z.string()),
  env: z.record(z.string(), z.string()),
  defaultCwd: z.string().default(""),
  defaultRole: z.string().default("developer"),
  requirements: z.object({
    os: z.array(z.string()).default(["win32"]),
    nodeVersion: z.string().optional(),
    authEnv: z.array(z.string()).default([]),
  }),
  detectCommand: z.string(),
  initBehavior: z.enum(["interactive", "daemon", "pipe"]).default("interactive"),
  allowedConfigs: z.array(z.string()).default([]),
  isCustom: z.boolean().default(false),
});

export type AgentPreset = z.infer<typeof agentPresetSchema>;

export const DEFAULT_PRESETS: readonly AgentPreset[] = [
  {
    id: "claude-code",
    name: "Claude Code CLI",
    description: "Agente de engenharia oficial da Anthropic para execução de comandos em terminal ConPTY.",
    executable: "claude",
    args: [],
    env: {
      ANTHROPIC_API_KEY: "",
    },
    defaultCwd: "",
    defaultRole: "engineer",
    requirements: {
      os: ["win32", "linux", "darwin"],
      authEnv: ["ANTHROPIC_API_KEY"],
    },
    detectCommand: "where.exe claude",
    initBehavior: "interactive",
    allowedConfigs: ["model", "cwd", "systemPrompt"],
    isCustom: false,
  },
  {
    id: "codex-cli",
    name: "OpenAI Codex CLI",
    description: "Agente CLI baseado no modelo de código da OpenAI para assistência e automação de desenvolvimento.",
    executable: "codex",
    args: [],
    env: {
      OPENAI_API_KEY: "",
    },
    defaultCwd: "",
    defaultRole: "developer",
    requirements: {
      os: ["win32", "linux", "darwin"],
      authEnv: ["OPENAI_API_KEY"],
    },
    detectCommand: "where.exe codex",
    initBehavior: "interactive",
    allowedConfigs: ["model", "cwd"],
    isCustom: false,
  },
  {
    id: "gemini-cli",
    name: "Gemini CLI",
    description: "Agente CLI oficial do ecossistema Google Gemini para pesquisa multimodal e análise de código.",
    executable: "gemini",
    args: [],
    env: {
      GEMINI_API_KEY: "",
    },
    defaultCwd: "",
    defaultRole: "researcher",
    requirements: {
      os: ["win32", "linux", "darwin"],
      authEnv: ["GEMINI_API_KEY"],
    },
    detectCommand: "where.exe gemini",
    initBehavior: "interactive",
    allowedConfigs: ["model", "cwd"],
    isCustom: false,
  },
  {
    id: "antigravity",
    name: "Antigravity CLI",
    description: "Agente CLI do Antigravity (agy): sessões interativas e modo --print para respostas não interativas.",
    executable: "agy",
    args: [],
    env: {},
    defaultCwd: "",
    defaultRole: "engineer",
    requirements: {
      os: ["win32"],
      authEnv: [],
    },
    detectCommand: "where.exe agy",
    initBehavior: "interactive",
    allowedConfigs: ["model", "cwd"],
    isCustom: false,
  },
  {
    id: "opencode",
    name: "OpenCode Multi-Agent CLI",
    description: "Agente autônomo open-source focado em execução de código, testes e refatoração assistida.",
    executable: "opencode",
    args: [],
    env: {},
    defaultCwd: "",
    defaultRole: "engineer",
    requirements: {
      os: ["win32", "linux", "darwin"],
      authEnv: [],
    },
    detectCommand: "where.exe opencode",
    initBehavior: "interactive",
    allowedConfigs: ["cwd"],
    isCustom: false,
  },
  {
    id: "shell-powershell",
    name: "Shell Puro (PowerShell)",
    description: "Sessão nativa do Windows PowerShell 7/5 via ConPTY real, sem wrapper de agente.",
    executable: "powershell.exe",
    args: ["-NoLogo"],
    env: {},
    defaultCwd: "",
    defaultRole: "devops",
    requirements: {
      os: ["win32"],
      authEnv: [],
    },
    detectCommand: "where.exe powershell.exe",
    initBehavior: "interactive",
    allowedConfigs: ["cwd"],
    isCustom: false,
  },
  {
    id: "shell-cmd",
    name: "Shell Puro (CMD)",
    description: "Prompt de comando nativo do Windows (cmd.exe) via ConPTY real.",
    executable: "cmd.exe",
    args: [],
    env: {},
    defaultCwd: "",
    defaultRole: "devops",
    requirements: {
      os: ["win32"],
      authEnv: [],
    },
    detectCommand: "where.exe cmd.exe",
    initBehavior: "interactive",
    allowedConfigs: ["cwd"],
    isCustom: false,
  },
  {
    id: "custom",
    name: "Executável Personalizado",
    description: "Preset configurável pelo usuário para invocar qualquer ferramenta de linha de comando ou script.",
    executable: "",
    args: [],
    env: {},
    defaultCwd: "",
    defaultRole: "developer",
    requirements: {
      os: ["win32"],
      authEnv: [],
    },
    detectCommand: "",
    initBehavior: "interactive",
    allowedConfigs: ["executable", "args", "env", "cwd", "defaultRole"],
    isCustom: true,
  },
];

export function validateImportedPreset(raw: unknown): { valid: true; preset: AgentPreset } | { valid: false; error: string } {
  const result = agentPresetSchema.safeParse(raw);
  if (!result.success) {
    return { valid: false, error: result.error.issues.map((e: any) => `${e.path.join(".")}: ${e.message}`).join(", ") };
  }
  const preset = result.data;
  return { valid: true, preset: { ...preset, isCustom: true } };
}
