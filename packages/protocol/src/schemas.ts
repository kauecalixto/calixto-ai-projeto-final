import { z } from "zod";

/**
 * Wire contract between the UI (and any other client) and agents.
 * Deliberately has NO dependency on @calixto/core: the renderer may import this file and must never
 * pull in node:sqlite. Constants are duplicated and a test in agents asserts they match core's.
 */
export const PROTOCOL_VERSION = 1;

export const PORTAL_ACTIONS = ["click", "fill", "cancel", "press", "scroll", "wait", "eval"] as const;
export const PORTAL_READS = ["text", "elements", "links", "screenshot", "console"] as const;
export const NODE_KINDS =["agent", "note", "file", "terminal", "qa_result", "milestone", "text", "group"] as const;
export const CONNECTION_KINDS = ["comm", "dep", "ref"] as const;
export const APP_STATE_KEYS = ["activeWorkspaceId"] as const;
export const SHELLS = ["cmd", "powershell", "wsl"] as const;
export type Shell = (typeof SHELLS)[number];

export const AGENT_ROLES = [
  "assistant",
  "researcher",
  "architect",
  "engineer",
  "developer",
  "reviewer",
  "critic",
  "leader",
  "orchestrator",
  "qa",
  "security",
  "documenter",
  "devops",
] as const;
export type AgentRole = (typeof AGENT_ROLES)[number];

export const AGENT_ADAPTERS = ["process", "provider"] as const;
export type AgentAdapter = (typeof AGENT_ADAPTERS)[number];

export const AGENT_STATES = [
  "created",
  "creating",
  "starting",
  "running",
  "waiting_input",
  "waiting_review",
  "idle",
  "completed",
  "failed",
  "stopping",
  "stopped",
  "cancelled",
] as const;
export type AgentState = (typeof AGENT_STATES)[number];

export const TASK_STATUSES = [
  "pending",
  "blocked",
  "ready",
  "in_progress",
  "qa",
  "review",
  "waiting_review",
  "completed",
  "failed",
  "cancelled",
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_STAGES = [
  "intake",
  "planning",
  "implementation",
  "qa",
  "review",
  "consolidation",
] as const;
export type TaskStage = (typeof TASK_STAGES)[number];

export const ACCOUNT_STATUSES = [
  "active",
  "expired",
  "missing_auth",
  "error",
] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

/** One JSON message per line (NDJSON). Hard cap so a peer cannot make the daemon buffer without bound. */
export const MAX_LINE_BYTES = 1024 * 1024;

export const ERROR_CODES = [
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "BAD_REQUEST",
  "INVALID_PARAMS",
  "METHOD_NOT_FOUND",
  "NOT_FOUND",
  "VALIDATION",
  "LIMIT_EXCEEDED",
  "INTERNAL",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export const requestSchema = z.object({
  v: z.literal(PROTOCOL_VERSION),
  id: z.union([z.string().max(64), z.number().int()]),
  method: z.string().min(1).max(100),
  params: z.unknown().optional(),
});
export type WireRequest = z.infer<typeof requestSchema>;

export const responseSchema = z.discriminatedUnion("ok", [
  z.object({ v: z.literal(PROTOCOL_VERSION), id: z.union([z.string(), z.number()]).nullable(), ok: z.literal(true), result: z.unknown() }),
  z.object({
    v: z.literal(PROTOCOL_VERSION),
    id: z.union([z.string(), z.number()]).nullable(),
    ok: z.literal(false),
    error: z.object({ code: z.enum(ERROR_CODES), message: z.string() }),
  }),
]);
export type WireResponse = z.infer<typeof responseSchema>;

const id = z.string().min(1).max(64);
const finite = z.number();

export const workspaceSchema = z.object({
  id: z.string(),
  name: z.string(),
  archived: z.boolean(),
  sortOrder: z.number(),
  camera: z.object({ x: z.number(), y: z.number(), zoom: z.number() }),
  settings: z.unknown(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const nodeSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  kind: z.enum(NODE_KINDS),
  x: z.number(),
  y: z.number(),
  w: z.number(),
  h: z.number(),
  z: z.number(),
  locked: z.boolean(),
  redacted: z.boolean(),
  groupId: z.string().nullable(),
  payload: z.unknown(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const connectionSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  from: z.string(),
  to: z.string(),
  kind: z.enum(CONNECTION_KINDS),
  directed: z.boolean(),
  policy: z.unknown(),
  createdAt: z.string(),
});

export const taskSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  parentId: z.string().nullable().optional(),
  title: z.string(),
  description: z.string().default(""),
  instructions: z.string().optional(),
  acceptanceCriteria: z.string().optional(),
  relevantFiles: z.array(z.string()).optional(),
  status: z.enum(TASK_STATUSES),
  agentId: z.string().nullable().optional(),
  assigneeId: z.string().nullable().optional(),
  assignedAgentId: z.string().nullable().optional(),
  stage: z.string().optional(),
  retryCount: z.number().int().optional(),
  maxRetries: z.number().int().optional(),
  dependencies: z.array(z.string()).default([]),
  result: z.unknown().nullable().optional(),
  results: z.unknown().optional(),
  errors: z.array(z.string()).optional(),
  errorMessage: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Task = z.infer<typeof taskSchema>;

export const accountSchema = z.object({
  id: z.string(),
  name: z.string(),
  provider: z.string(),
  active: z.boolean(),
  authType: z.string(),
  nonSecretId: z.string(),
  status: z.enum(ACCOUNT_STATUSES),
  settings: z.unknown().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Account = z.infer<typeof accountSchema>;

export const fileLockSchema = z.object({
  workspaceId: z.string(),
  filePath: z.string(),
  agentId: z.string(),
  acquiredAt: z.string(),
  expiresAt: z.string(),
});
export type FileLock = z.infer<typeof fileLockSchema>;

export const noteHistorySchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  noteId: z.string(),
  version: z.number(),
  content: z.string(),
  author: z.string(),
  createdAt: z.string(),
});
export type NoteHistory = z.infer<typeof noteHistorySchema>;

export const terminalSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  shell: z.enum(SHELLS),
  pid: z.number().int(),
  cols: z.number().int(),
  rows: z.number().int(),
  state: z.enum(["running", "exited"]),
  exitCode: z.number().int().nullable(),
  createdAt: z.string(),
  lastOutputAt: z.string().optional(),
});
export type Terminal = z.infer<typeof terminalSchema>;

export const agentSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  nodeId: z.string(),
  name: z.string(),
  role: z.enum(AGENT_ROLES),
  adapter: z.enum(AGENT_ADAPTERS),
  provider: z.string(),
  model: z.string(),
  systemPrompt: z.string(),
  cwd: z.string(),
  policy: z.unknown(),
  state: z.enum(AGENT_STATES),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Agent = z.infer<typeof agentSchema>;

const method = <P extends z.ZodType, R extends z.ZodType>(params: P, result: R) => ({ params, result });
const dim = (max: number) => z.number().int().min(1).max(max);
const partituraNodeSchema = z.object({
  kind: z.enum(NODE_KINDS),
  x: z.number(),
  y: z.number(),
  w: z.number().positive(),
  h: z.number().positive(),
  payload: z.record(z.string(), z.unknown()),
});
const partituraDataSchema = z.object({
  nodes: z.array(partituraNodeSchema).min(1).max(200),
  connections: z
    .array(z.object({ from: z.number().int().min(0), to: z.number().int().min(0), kind: z.enum(CONNECTION_KINDS), directed: z.boolean() }))
    .max(500),
});
const partituraSchema = z.object({
  id: z.string(),
  name: z.string(),
  data: partituraDataSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});
const presetOut = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  executable: z.string(),
  args: z.array(z.string()),
  env: z.record(z.string(), z.string()),
  defaultCwd: z.string(),
  defaultRole: z.string(),
  requirements: z.object({
    os: z.array(z.string()),
    nodeVersion: z.string().optional(),
    authEnv: z.array(z.string()).optional(),
  }),
  detectCommand: z.string(),
  initBehavior: z.enum(["interactive", "daemon", "pipe"]),
  allowedConfigs: z.array(z.string()),
  isCustom: z.boolean(),
});

const none = z.object({}).strict();
const skillTargetId = z.enum(["claude", "agents", "antigravity", "hermes"]);
const skillTargetStatusSchema = z.object({
  id: skillTargetId,
  label: z.string(),
  path: z.string(),
  rootExists: z.boolean(),
  skills: z.array(z.object({ name: z.string(), managed: z.boolean(), source: z.string().nullable() })),
});
const ws = z.object({ workspaceId: id });

/** Every method, its strictly validated parameters and its result shape. Unknown keys are rejected. */
export const methods = {
  ping: method(none, z.object({ pong: z.literal(true) })),

  // `directory`: pasta do projeto (); vira o diretório padrão dos terminais novos do espaço de trabalho.
  "workspace.create": method(z.object({ name: z.string().max(200), directory: z.string().min(1).max(1024).optional() }).strict(), workspaceSchema),
  "workspace.list": method(
    z.object({ query: z.string().max(200).optional(), includeArchived: z.boolean().optional() }).strict(),
    z.array(workspaceSchema),
  ),
  "workspace.get": method(ws.strict(), workspaceSchema),
  "workspace.rename": method(ws.extend({ name: z.string().max(200) }).strict(), workspaceSchema),
  "workspace.setDirectory": method(ws.extend({ directory: z.string().min(1).max(1024) }).strict(), workspaceSchema),
  "workspace.setArchived": method(ws.extend({ archived: z.boolean() }).strict(), workspaceSchema),
  "workspace.duplicate": method(ws.strict(), workspaceSchema),
  "workspace.delete": method(ws.strict(), z.object({})),
  "workspace.setCamera": method(ws.extend({ x: finite, y: finite, zoom: finite }).strict(), z.object({})),
  // Consumo dos agentes lido de arquivos locais das CLIs (só contagens; ver packages/agents/src/usage.ts).
  "usage.summary": method(
    none,
    z.object({
      generatedAt: z.string(),
      providers: z.array(
        z.object({
          id: z.enum(["claude", "codex", "antigravity"]),
          available: z.boolean(),
          unit: z.enum(["tokens", "sessions"]),
          recent: z.number(),
          messages: z.number(),
          week: z.number(),
          peak: z.number(),
          percent: z.number().nullable(),
          percentBasis: z.enum(["cli", "peak"]).nullable(),
          lastActivity: z.string().nullable(),
        }),
      ),
    }),
  ),
  // Skills escolhidas pelo usuário (ver packages/agents/src/skills.ts): destinos fixos, nada vem pronto.
  "skills.inspect": method(
    z.object({ source: z.string().min(1).max(1024) }).strict(),
    z.object({ name: z.string(), description: z.string(), files: z.number(), bytes: z.number() }),
  ),
  "skills.status": method(none, z.array(skillTargetStatusSchema)),
  "skills.install": method(z.object({ source: z.string().min(1).max(1024), target: skillTargetId }).strict(), skillTargetStatusSchema),
  "skills.remove": method(z.object({ name: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/), target: skillTargetId }).strict(), skillTargetStatusSchema),
  "workspace.storageUsage": method(
    ws.strict(),
    z.object({ nodes: z.number(), connections: z.number(), events: z.number(), approxBytes: z.number() }),
  ),

  "appState.get": method(
    z.object({ key: z.enum(APP_STATE_KEYS) }).strict(),
    z.object({ value: z.string().nullable() }),
  ),
  "appState.set": method(
    z.object({ key: z.enum(APP_STATE_KEYS), value: z.string().max(64).nullable() }).strict(),
    z.object({}),
  ),
  "appState.resolveActiveWorkspace": method(none, z.object({ workspaceId: z.string().nullable() })),

  "node.add": method(
    ws
      .extend({
        kind: z.enum(NODE_KINDS),
        x: finite,
        y: finite,
        w: finite,
        h: finite,
        z: z.number().int().optional(),
        payload: z.unknown().optional(),
      })
      .strict(),
    nodeSchema,
  ),
  "node.list": method(ws.strict(), z.array(nodeSchema)),
  "node.update": method(
    ws
      .extend({
        nodeId: id,
        patch: z
          .object({
            x: finite.optional(),
            y: finite.optional(),
            w: finite.optional(),
            h: finite.optional(),
            z: z.number().int().optional(),
            locked: z.boolean().optional(),
            redacted: z.boolean().optional(),
            groupId: z.string().nullable().optional(),
            payload: z.unknown().optional(),
          })
          .strict(),
      })
      .strict(),
    nodeSchema,
  ),
  "node.delete": method(ws.extend({ nodeId: id }).strict(), z.object({})),

  "connection.create": method(
    ws
      .extend({
        from: id,
        to: id,
        kind: z.enum(CONNECTION_KINDS),
        directed: z.boolean().optional(),
        policy: z.unknown().optional(),
      })
      .strict(),
    connectionSchema,
  ),
  "connection.list": method(ws.strict(), z.array(connectionSchema)),
  "connection.delete": method(ws.extend({ connectionId: id }).strict(), z.object({})),

  "terminal.create": method(
    ws
      .extend({
        shell: z.enum(SHELLS).optional(),
        cols: dim(500).optional(),
        rows: dim(200).optional(),
        /** Single line typed into the shell right after it starts (how agent CLIs such as `claude` are launched). */
        command: z.string().max(4096).optional(),
        cwd: z.string().min(1).max(1024).optional(),
        /** Distribuição do WSL (só vale com `shell: "wsl"`); sem ela, a padrão do Windows. */
        distro: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/).optional(),
      })
      .strict(),
    terminalSchema,
  ),
  "terminal.list": method(ws.strict(), z.array(terminalSchema)),
  "terminal.write": method(ws.extend({ terminalId: id, data: z.string().max(65536) }).strict(), z.object({})),
  // Instrução do Calixto/usuário para o agente deste terminal (atribuição de responsabilidade etc.): digita o texto, espera
  // e confirma com Enter (como as TUIs exigem). Com o Language Engine ligado, o texto vai no idioma de trabalho do agente.
  "terminal.instruct": method(
    ws.extend({ terminalId: id, text: z.string().min(1).max(20_000) }).strict(),
    z.object({ translated: z.boolean(), fallbackReason: z.string().nullable() }),
  ),
  "terminal.resize": method(
    ws.extend({ terminalId: id, cols: dim(500), rows: dim(200) }).strict(),
    z.object({}),
  ),
  "terminal.screen": method(ws.extend({ terminalId: id }).strict(), z.object({ lines: z.array(z.string()) })),
  "terminal.kill": method(ws.extend({ terminalId: id }).strict(), z.object({})),
  "terminal.scrollback": method(
    ws.extend({ terminalId: id }).strict(),
    z.object({ data: z.string(), truncated: z.boolean() }),
  ),

  "agent.create": method(
    ws
      .extend({
        nodeId: id,
        name: z.string().min(1).max(200),
        role: z.enum(AGENT_ROLES).optional(),
        adapter: z.enum(AGENT_ADAPTERS).optional(),
        provider: z.string().max(100).optional(),
        model: z.string().max(200).optional(),
        systemPrompt: z.string().optional(),
        cwd: z.string().optional(),
        policy: z.unknown().optional(),
      })
      .strict(),
    agentSchema,
  ),
  "agent.get": method(ws.extend({ agentId: id }).strict(), agentSchema),
  "agent.list": method(ws.strict(), z.array(agentSchema)),
  "agent.update": method(
    ws
      .extend({
        agentId: id,
        name: z.string().min(1).max(200).optional(),
        role: z.enum(AGENT_ROLES).optional(),
        model: z.string().max(200).optional(),
        systemPrompt: z.string().optional(),
        cwd: z.string().optional(),
        policy: z.unknown().optional(),
        state: z.enum(AGENT_STATES).optional(),
      })
      .strict(),
    agentSchema,
  ),
  "agent.delete": method(ws.extend({ agentId: id }).strict(), z.object({})),
  "agent.ask": method(
    ws
      .extend({
        fromAgentId: id.optional(),
        fromNodeId: id.optional(),
        target: z.string().min(1),
        prompt: z.string().min(1),
        timeoutMs: z.number().int().positive().optional(),
      })
      .strict(),
    z.object({
      taskId: id,
      status: z.enum(["completed", "failed", "pending"]),
      reply: z.string(),
      // Só existe quando o Language Engine mexeu no pedido ou na resposta. O original fica sempre disponível.
      language: z
        .object({
          sentToAgent: z.string(),
          promptTranslated: z.boolean(),
          promptOptimized: z.boolean(),
          providerId: z.string().nullable(),
          fallbackReason: z.string().nullable(),
          tokensBefore: z.number(),
          tokensAfter: z.number(),
          replyTranslated: z.boolean(),
          replyOriginal: z.string().optional(),
        })
        .optional(),
    }),
  ),
  "agent.check": method(
    ws.extend({ agentId: id }).strict(),
    z.object({
      agentId: id,
      state: z.enum(AGENT_STATES),
      activeTaskId: id.nullable(),
      output: z.string().optional(),
    }),
  ),

  "preset.list": method(none, z.array(presetOut)),
  // Presets do usuario (executavel + argumentos). Sem env: nada de segredo guardado em texto.
  "preset.create": method(
    z
      .object({
        name: z.string().min(1).max(100),
        description: z.string().max(500).optional(),
        executable: z.string().min(1).max(260),
        args: z.array(z.string().max(500)).max(50).optional(),
      })
      .strict(),
    presetOut,
  ),
  "preset.delete": method(z.object({ id }).strict(), z.object({})),

  // Calixto Language Engine. O conteúdo das configurações é validado no servidor (sanitizeLanguageSettings).
  "language.settings.get": method(none, z.object({ settings: z.record(z.string(), z.unknown()) })),
  "language.settings.set": method(
    z.object({ settings: z.record(z.string(), z.unknown()) }).strict(),
    z.object({ settings: z.record(z.string(), z.unknown()) }),
  ),
  "language.metrics": method(
    none,
    z.object({ snapshot: z.record(z.string(), z.unknown()), recent: z.array(z.record(z.string(), z.unknown())) }),
  ),
  // Mostra o que seria enviado/exibido, sem enviar nada a nenhum terminal.
  "language.preview": method(
    z
      .object({
        text: z.string().min(1).max(100_000),
        direction: z.enum(["outbound", "inbound"]).optional(),
        agentName: z.string().min(1).max(64).optional(),
      })
      .strict(),
    z.object({ result: z.record(z.string(), z.unknown()) }),
  ),
  "preset.detect": method(
    z.object({ command: z.string().min(1).max(200) }).strict(),
    z.object({ available: z.boolean(), path: z.string().nullable() }),
  ),

  // Partituras: arranjos salvos do canvas (nós + responsabilidades + conexões), globais ao usuário
  "partitura.create": method(
    z.object({ name: z.string().min(1).max(100), data: partituraDataSchema }).strict(),
    partituraSchema,
  ),
  "partitura.list": method(none, z.array(partituraSchema)),
  "partitura.update": method(
    z.object({ id, name: z.string().min(1).max(100).optional(), data: partituraDataSchema.optional() }).strict(),
    partituraSchema,
  ),
  "partitura.delete": method(z.object({ id }).strict(), z.object({})),

  "role.create": method(
    z
      .object({
        name: z.string().min(1).max(100),
        description: z.string().max(500).optional(),
        systemPrompt: z.string().max(20000).optional(),
      })
      .strict(),
    z.object({ id: z.string(), name: z.string(), description: z.string(), systemPrompt: z.string() }),
  ),
  "role.delete": method(z.object({ id }).strict(), z.object({})),
  "role.list": method(
    none,
    z.array(
      z.object({
        custom: z.boolean().optional(),
        id: z.string(),
        name: z.string(),
        description: z.string(),
        responsibilities: z.array(z.string()),
        systemPrompt: z.string(),
        scopeLimits: z.array(z.string()),
        completionCriteria: z.array(z.string()),
        deliverablesFormat: z.string(),
        allowedTools: z.array(z.string()),
        communicationRules: z.array(z.string()),
      }),
    ),
  ),
  "role.get": method(
    z.object({ role: z.string().min(1).max(64) }).strict(),
    z.object({
      id: z.string(),
      name: z.string(),
      description: z.string(),
      responsibilities: z.array(z.string()),
      systemPrompt: z.string(),
      scopeLimits: z.array(z.string()),
      completionCriteria: z.array(z.string()),
      deliverablesFormat: z.string(),
      allowedTools: z.array(z.string()),
      communicationRules: z.array(z.string()),
    }),
  ),

  // Tasks & Multi-Agent Coordination
  "task.create": method(
    ws
      .extend({
        agentId: id.optional(),
        assigneeId: id.optional(),
        parentId: id.optional(),
        title: z.string().min(1).max(200),
        description: z.string().max(2000).optional(),
        instructions: z.string().optional(),
        stage: z.string().optional(),
        dependencies: z.array(id).optional(),
        maxRetries: z.number().int().positive().optional(),
      })
      .strict(),
    taskSchema,
  ),
  "task.list": method(
    ws
      .extend({
        agentId: id.optional(),
        assigneeId: id.optional(),
        status: z.enum(TASK_STATUSES).optional(),
        stage: z.string().optional(),
        parentId: id.nullable().optional(),
      })
      .strict(),
    z.array(taskSchema),
  ),
  "task.get": method(ws.extend({ taskId: id }).strict(), taskSchema),
  "task.update": method(
    ws
      .extend({
        taskId: id,
        patch: z.record(z.string(), z.unknown()).optional(),
        status: z.enum(TASK_STATUSES).optional(),
        stage: z.string().optional(),
        results: z.record(z.string(), z.unknown()).optional(),
        errorMessage: z.string().nullable().optional(),
      })
      .strict(),
    taskSchema,
  ),
  "task.delete": method(ws.extend({ taskId: id }).strict(), z.object({})),
  "task.cancel": method(ws.extend({ taskId: id }).strict(), taskSchema),
  "task.workflow": method(
    ws
      .extend({
        title: z.string().min(1).max(200),
        description: z.string().max(2000),
        leaderAgentId: id.optional(),
        developerAgentId: id.optional(),
        qaAgentId: id.optional(),
        reviewerAgentId: id.optional(),
      })
      .strict(),
    z.object({
      rootTask: taskSchema,
      subtasks: z.array(taskSchema),
    }),
  ),

  // Account Management
  "account.create": method(
    z
      .object({
        name: z.string().min(1).max(100),
        provider: z.string().min(1).max(100),
        authType: z.string().optional(),
        apiKey: z.string().optional(),
        active: z.boolean().optional(),
        settings: z.record(z.string(), z.unknown()).optional(),
      })
      .strict(),
    accountSchema,
  ),
  "account.list": method(
    z.object({ provider: z.string().optional() }).strict(),
    z.array(accountSchema),
  ),
  "account.get": method(z.object({ id: id }).strict(), accountSchema),
  "account.update": method(
    z
      .object({
        id: id,
        name: z.string().min(1).max(100).optional(),
        apiKey: z.string().optional(),
        active: z.boolean().optional(),
        status: z.enum(ACCOUNT_STATUSES).optional(),
        settings: z.record(z.string(), z.unknown()).optional(),
      })
      .strict(),
    accountSchema,
  ),
  "account.delete": method(z.object({ id: id }).strict(), z.object({})),
  "account.setActive": method(z.object({ id: id }).strict(), accountSchema),
  "account.triggerLogin": method(
    z.object({ provider: z.string() }).strict(),
    z.object({ command: z.string(), binary: z.string(), description: z.string() }),
  ),

  // File Locks (prevent multi-agent conflicts)
  "fileLock.acquire": method(
    ws
      .extend({
        filePath: z.string().min(1),
        agentId: id,
        ttlSeconds: z.number().int().positive().optional(),
      })
      .strict(),
    z.object({
      ok: z.boolean(),
      lock: fileLockSchema.optional(),
      error: z.string().optional(),
    }),
  ),
  "fileLock.release": method(
    ws.extend({ filePath: z.string().min(1), agentId: id }).strict(),
    z.object({ ok: z.boolean() }),
  ),
  "fileLock.list": method(ws.strict(), z.array(fileLockSchema)),

  /** An agent asks the app to notify the user (`calixto notify`). The daemon only relays it as a `user.notify` event. */
  "notify.send": method(
    ws.extend({ message: z.string().min(1).max(1000), from: z.string().max(200).optional() }).strict(),
    z.object({}),
  ),

  // Shared Notes & Permissions
  "note.read": method(
    ws.extend({ noteId: z.string().min(1), actor: z.string().optional() }).strict(),
    z.object({
      id: z.string(),
      workspaceId: z.string(),
      title: z.string(),
      content: z.string(),
      version: z.number(),
      updatedAt: z.string(),
    }),
  ),
  "note.write": method(
    ws.extend({ noteId: z.string().min(1), content: z.string(), actor: z.string().optional() }).strict(),
    z.object({
      id: z.string(),
      workspaceId: z.string(),
      title: z.string(),
      content: z.string(),
      version: z.number(),
      updatedAt: z.string(),
    }),
  ),
  "note.history": method(ws.extend({ noteId: z.string().min(1) }).strict(), z.array(noteHistorySchema)),
  "note.import": method(
    ws.extend({ filePath: z.string().min(1), actor: z.string().optional() }).strict(),
    z.object({
      id: z.string(),
      workspaceId: z.string(),
      title: z.string(),
      content: z.string(),
      version: z.number(),
      updatedAt: z.string(),
    }),
  ),

  // Execution Runtimes
  "runtime.list": method(
    none,
    z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        type: z.string(),
        available: z.boolean(),
        description: z.string(),
        capabilities: z.array(z.string()),
        limitations: z.array(z.string()),
      }),
    ),
  ),
  "runtime.detect": method(
    z.object({ runtime: z.string() }).strict(),
    z.object({
      runtime: z.string(),
      available: z.boolean(),
      version: z.string().optional(),
      details: z.record(z.string(), z.unknown()).optional(),
    }),
  ),

  // Direct AI Provider API Execution
  "provider.execute": method(
    z
      .object({
        provider: z.string(),
        model: z.string(),
        prompt: z.string(),
        apiKey: z.string().optional(),
        accountId: z.string().optional(),
        maxTokens: z.number().int().positive().optional(),
        temperature: z.number().optional(),
        stream: z.boolean().optional(),
      })
      .strict(),
    z.object({
      reply: z.string(),
      promptTokens: z.number(),
      completionTokens: z.number(),
      latencyMs: z.number(),
    }),
  ),
  // Agente com ferramentas: loop modelo -> ferramenta -> modelo, com limite de turnos e log de cada chamada.
  "agent.loop": method(
    ws
      .extend({
        prompt: z.string().min(1).max(4000),
        maxTurns: z.number().int().min(1).max(20).optional(),
        providers: z.array(z.string().min(1).max(40)).min(1).max(5).optional(),
        /** Identifica esta execução para poder cancelá-la com `agent.cancel`. */
        runId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(),
      })
      .strict(),
    z.object({
      status: z.enum(["done", "max_turns", "model_error", "cancelled"]),
      answer: z.string(),
      turns: z.number().int(),
      models: z.array(z.string()),
      error: z.string().optional(),
      toolLog: z.array(
        z.object({
          turn: z.number().int(),
          tool: z.string(),
          ok: z.boolean(),
          durationMs: z.number(),
          args: z.string(),
          preview: z.string(),
          injectionSuspected: z.boolean(),
          refusedReason: z.string().optional(),
        }),
      ),
    }),
  ),
  /** Interrompe um `agent.loop` em andamento (o modelo e as ferramentas param; nada fica rodando). */
  "agent.cancel": method(ws.extend({ runId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/) }).strict(), z.object({ cancelled: z.boolean() })),
  // File Explorer & Git (Parte J - Requirements 31 & 32)
  "file.list": method(
    ws.extend({ path: z.string().optional() }).strict(),
    z.object({
      root: z.string(),
      items: z.array(
        z.object({
          name: z.string(),
          path: z.string(),
          isDirectory: z.boolean(),
          size: z.number(),
          mtime: z.string(),
          modified: z.boolean().optional(),
        }),
      ),
    }),
  ),
  "file.read": method(
    ws.extend({ path: z.string(), maxBytes: z.number().int().positive().optional() }).strict(),
    z.object({
      content: z.string(),
      truncated: z.boolean(),
      size: z.number(),
    }),
  ),
  "file.write": method(
    ws.extend({ path: z.string(), content: z.string() }).strict(),
    z.object({ written: z.number() }),
  ),

  "git.status": method(
    ws.extend({ path: z.string().optional() }).strict(),
    z.object({
      available: z.boolean(),
      branch: z.string().nullable(),
      clean: z.boolean(),
      modifiedFiles: z.array(
        z.object({
          path: z.string(),
          status: z.string(),
          staged: z.boolean(),
        }),
      ),
    }),
  ),
  "git.diff": method(
    ws.extend({ path: z.string().optional(), file: z.string().optional() }).strict(),
    z.object({
      available: z.boolean(),
      diff: z.string(),
    }),
  ),
  "git.log": method(
    ws.extend({ path: z.string().optional(), maxCount: z.number().int().min(1).max(50).optional() }).strict(),
    z.object({
      available: z.boolean(),
      commits: z.array(z.object({ hash: z.string(), message: z.string() })),
    }),
  ),

  // Portal & Browser Automation (Parte K - Requirements 33 & 34)
  // Resposta do app a um pedido de portal (só o app pode chamar; ver packages/agents/src/portal-bridge.ts).
  "portal.bridgeReply": method(
    z.object({ requestId: z.string().min(1).max(64), ok: z.boolean(), result: z.unknown().optional(), error: z.string().max(2000).optional() }).strict(),
    z.object({ delivered: z.boolean() }),
  ),
  "portal.navigate": method(
    ws.extend({ nodeId: id, url: z.string().min(1).max(2000) }).strict(),
    z.object({
      nodeId: id,
      url: z.string(),
      title: z.string(),
      status: z.number().int(),
    }),
  ),
  "portal.getAccessibilityTree": method(
    ws.extend({ nodeId: id }).strict(),
    z.object({
      nodeId: id,
      url: z.string(),
      tree: z.unknown(),
    }),
  ),
  "portal.action": method(
    ws
      .extend({
        nodeId: id,
        action: z.enum(PORTAL_ACTIONS),
        selector: z.string().max(2000).optional(),
        value: z.string().max(20_000).optional(),
        /** click: clica pelo texto visível (sem seletor); wait: espera o texto aparecer */
        text: z.string().max(500).optional(),
        /** press: Enter, Tab, Escape, ArrowDown... ou um caractere; scroll: up, down, top, bottom ou pixels */
        key: z.string().max(40).optional(),
        timeoutMs: z.number().int().min(100).max(25_000).optional(),
        /** eval: expressão JavaScript executada na página */
        expression: z.string().max(20_000).optional(),
      })
      .strict(),
    z.object({
      nodeId: id,
      action: z.enum(PORTAL_ACTIONS),
      success: z.boolean(),
      message: z.string(),
      data: z.unknown().optional(),
    }),
  ),
  // Leitura da página aberta no portal: texto (pesquisa), elementos com seletor e links (QA), screenshot em arquivo e console.
  "portal.read": method(
    ws.extend({ nodeId: id, what: z.enum(PORTAL_READS), selector: z.string().max(2000).optional(), fullPage: z.boolean().optional(), clear: z.boolean().optional() }).strict(),
    z.object({ nodeId: id, what: z.enum(PORTAL_READS), url: z.string(), data: z.unknown() }),
  ),

  // System & Diagnostics (Parte M & N - Requirements 40, 41)
  "system.diagnostics": method(
    ws.strict(),
    z.object({
      platform: z.string(),
      nodeVersion: z.string(),
      gitAvailable: z.boolean(),
      gitVersion: z.string().nullable(),
      activeTerminals: z.number(),
      activeAgents: z.number(),
      activeTasks: z.number(),
      memoryUsageMb: z.number(),
    }),
  ),
} as const;

export type Methods = typeof methods;
export type MethodName = keyof Methods;
export type MethodParams<M extends MethodName> = z.input<Methods[M]["params"]>;
export type MethodResult<M extends MethodName> = z.output<Methods[M]["result"]>;

/** Handshake is separate: it is the only message accepted before authentication. */
export const helloParamsSchema = z.object({ token: z.string().min(16).max(256), clientName: z.string().max(100).optional() }).strict();
export const helloResultSchema = z.object({ protocol: z.literal(PROTOCOL_VERSION), server: z.literal("agents") });

export const eventSchemas = {
  "terminal.data": z.object({ id: z.string(), workspaceId: z.string(), data: z.string() }),
  "terminal.exit": z.object({
    id: z.string(),
    workspaceId: z.string(),
    exitCode: z.number().int(),
    signal: z.number().int().nullable(),
  }),
  /** The daemon changed nodes, connections or agents (e.g. through the CLI): clients should reload the canvas. */
  "canvas.changed": z.object({ workspaceId: z.string(), method: z.string() }),
  "user.notify": z.object({ workspaceId: z.string(), message: z.string(), from: z.string().optional() }),
  /**
   * Um pedido entre agentes (`agent.ask`) mudou de fase. É o que a tela anima nos fios: só o que realmente aconteceu.
   * `fromNodeId` é nulo quando quem pergunta é o usuário (chat). Fases: sending (entregando o pedido), processing (entregue,
   * o agente trabalha), done (resposta recebida), pending (sem resposta no prazo / aguardando o agente), failed (não entregue).
   */
  "agent.comm": z.object({
    workspaceId: z.string(),
    commId: z.string(),
    fromNodeId: z.string().nullable(),
    toNodeId: z.string(),
    phase: z.enum(["sending", "processing", "done", "pending", "failed"]),
  }),
  /** O daemon pede ao app para executar algo num portal (navegador real); o app responde com `portal.bridgeReply`. */
  "portal.request": z.object({
    requestId: z.string(),
    op: z.enum(["navigate", "tree", "click", "fill", "cancel", "press", "scroll", "wait", "eval", ...PORTAL_READS]),
    nodeId: z.string(),
    url: z.string().optional(),
    selector: z.string().optional(),
    value: z.string().optional(),
    text: z.string().optional(),
    key: z.string().optional(),
    timeoutMs: z.number().optional(),
    expression: z.string().optional(),
    fullPage: z.boolean().optional(),
    clear: z.boolean().optional(),
  }),
} as const;

export type EventSchemas = typeof eventSchemas;
export type EventName = keyof EventSchemas;
export type EventParams<E extends EventName> = z.infer<EventSchemas[E]>;

export type WireEvent = {
  [E in EventName]: { v: typeof PROTOCOL_VERSION; event: E; params: EventParams<E> };
}[EventName];
