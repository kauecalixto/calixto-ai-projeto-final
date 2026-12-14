import { inTransaction, type Db } from "./db.ts";
import { createContext, NotFoundError, ValidationError, type Context } from "./context.ts";
import { AGENT_ADAPTERS, AGENT_ROLES, AGENT_STATES } from "./migrations.ts";

export type AgentRole = (typeof AGENT_ROLES)[number];
export type AgentAdapter = (typeof AGENT_ADAPTERS)[number];
export type AgentState = (typeof AGENT_STATES)[number];

export interface Agent {
  readonly id: string;
  readonly workspaceId: string;
  readonly nodeId: string;
  readonly name: string;
  readonly role: AgentRole;
  readonly adapter: AgentAdapter;
  readonly provider: string;
  readonly model: string;
  readonly systemPrompt: string;
  readonly cwd: string;
  readonly policy: unknown;
  readonly state: AgentState;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CreateAgentParams {
  readonly id?: string | undefined;
  readonly workspaceId: string;
  readonly nodeId: string;
  readonly name: string;
  readonly role?: AgentRole | string | undefined;
  readonly adapter?: AgentAdapter | undefined;
  readonly provider?: string | undefined;
  readonly model?: string | undefined;
  readonly systemPrompt?: string | undefined;
  readonly cwd?: string | undefined;
  readonly policy?: unknown;
  readonly state?: AgentState | undefined;
}

export interface UpdateAgentParams {
  readonly workspaceId: string;
  readonly agentId?: string | undefined;
  readonly id?: string | undefined;
  readonly nodeId?: string | undefined;
  readonly name?: string | undefined;
  readonly role?: AgentRole | string | undefined;
  readonly adapter?: AgentAdapter | undefined;
  readonly provider?: string | undefined;
  readonly model?: string | undefined;
  readonly systemPrompt?: string | undefined;
  readonly cwd?: string | undefined;
  readonly policy?: unknown;
  readonly state?: AgentState | undefined;
}

export interface AgentIdParams {
  readonly workspaceId: string;
  readonly agentId?: string | undefined;
  readonly id?: string | undefined;
}

export interface ListAgentsParams {
  readonly workspaceId: string;
}

type AgentRow = {
  id: string;
  workspace_id: string;
  node_id: string;
  name: string;
  role: string;
  adapter: AgentAdapter;
  provider: string;
  model: string;
  system_prompt: string;
  cwd: string;
  policy_json: string;
  state: AgentState;
  created_at: string;
  updated_at: string;
};

const toAgent = (r: AgentRow): Agent => ({
  id: r.id,
  workspaceId: r.workspace_id,
  nodeId: r.node_id,
  name: r.name,
  role: r.role as AgentRole,
  adapter: r.adapter,
  provider: r.provider,
  model: r.model,
  systemPrompt: r.system_prompt,
  cwd: r.cwd,
  policy: JSON.parse(r.policy_json) as unknown,
  state: r.state,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

function toContext(target: Db | Context): Context {
  if ("db" in target && typeof target.now === "function" && typeof target.newId === "function") {
    return target;
  }
  return createContext(target as Db);
}

function getExtra(obj: unknown, key: string): unknown {
  if (typeof obj === "object" && obj !== null) {
    return (obj as Record<string, unknown>)[key];
  }
  return undefined;
}

function cleanName(name: string): string {
  if (typeof name !== "string") throw new ValidationError("agent name must be a string");
  const trimmed = name.trim();
  if (trimmed.length === 0) throw new ValidationError("agent name must not be empty");
  return trimmed;
}

export function createAgent(dbOrCtx: Db | Context, params: CreateAgentParams): Agent {
  const ctx = toContext(dbOrCtx);
  const workspaceId = params.workspaceId ?? (getExtra(params, "workspace_id") as string | undefined);
  if (!workspaceId) throw new ValidationError("workspaceId is required");
  const nodeId = params.nodeId ?? (getExtra(params, "node_id") as string | undefined);
  if (!nodeId) throw new ValidationError("nodeId is required");
  const name = cleanName(params.name);
  const role = (params.role ?? "assistant") as string;
  const adapter = params.adapter ?? "process";
  if (!(AGENT_ADAPTERS as readonly string[]).includes(adapter)) {
    throw new ValidationError(`unknown agent adapter: ${adapter}`);
  }
  const provider = params.provider ?? "local";
  const model = params.model ?? "default";
  const systemPrompt =
    params.systemPrompt ?? (getExtra(params, "system_prompt") as string | undefined) ?? "";
  const cwd = params.cwd ?? "";
  const rawPolicy =
    params.policy !== undefined
      ? params.policy
      : getExtra(params, "policy_json");
  const policyJson =
    typeof rawPolicy === "string"
      ? rawPolicy
      : JSON.stringify(rawPolicy ?? {});
  const state = params.state ?? "idle";
  if (!(AGENT_STATES as readonly string[]).includes(state)) {
    throw new ValidationError(`unknown agent state: ${state}`);
  }

  return inTransaction(ctx.db, () => {
    const id = params.id ?? ctx.newId();
    const now = ctx.now();
    ctx.db
      .prepare(
        `INSERT INTO agent (
          id, workspace_id, node_id, name, role, adapter, provider, model, system_prompt, cwd, policy_json, state, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        workspaceId,
        nodeId,
        name,
        role,
        adapter,
        provider,
        model,
        systemPrompt,
        cwd,
        policyJson,
        state,
        now,
        now,
      );
    return getAgent(ctx, { workspaceId, agentId: id });
  });
}

export function getAgent(
  dbOrCtx: Db | Context,
  paramsOrWorkspaceId: AgentIdParams | string,
  maybeAgentId?: string,
): Agent {
  const ctx = toContext(dbOrCtx);
  let workspaceId: string;
  let agentId: string;

  if (typeof paramsOrWorkspaceId === "string") {
    workspaceId = paramsOrWorkspaceId;
    agentId = maybeAgentId ?? "";
  } else {
    workspaceId = paramsOrWorkspaceId.workspaceId;
    agentId = paramsOrWorkspaceId.agentId ?? paramsOrWorkspaceId.id ?? "";
  }

  if (!workspaceId) throw new ValidationError("workspaceId is required");
  if (!agentId) throw new ValidationError("agentId is required");

  const row = ctx.db
    .prepare("SELECT * FROM agent WHERE workspace_id = ? AND id = ?")
    .get(workspaceId, agentId) as AgentRow | undefined;
  if (!row) throw new NotFoundError("agent", agentId);
  return toAgent(row);
}

export function listAgents(
  dbOrCtx: Db | Context,
  paramsOrWorkspaceId: ListAgentsParams | string,
): Agent[] {
  const ctx = toContext(dbOrCtx);
  const workspaceId =
    typeof paramsOrWorkspaceId === "string"
      ? paramsOrWorkspaceId
      : paramsOrWorkspaceId.workspaceId;
  if (!workspaceId) throw new ValidationError("workspaceId is required");

  const rows = ctx.db
    .prepare("SELECT * FROM agent WHERE workspace_id = ? ORDER BY created_at, id")
    .all(workspaceId) as AgentRow[];
  return rows.map(toAgent);
}

export function updateAgent(dbOrCtx: Db | Context, params: UpdateAgentParams): Agent {
  const ctx = toContext(dbOrCtx);
  const workspaceId = params.workspaceId ?? (getExtra(params, "workspace_id") as string | undefined);
  const agentId =
    params.agentId ??
    params.id ??
    (getExtra(params, "agent_id") as string | undefined);
  if (!workspaceId) throw new ValidationError("workspaceId is required");
  if (!agentId) throw new ValidationError("agentId is required");

  return inTransaction(ctx.db, () => {
    const current = getAgent(ctx, { workspaceId, agentId });
    const nodeId =
      params.nodeId ?? (getExtra(params, "node_id") as string | undefined) ?? current.nodeId;
    const name = params.name !== undefined ? cleanName(params.name) : current.name;
    const role = (params.role ?? current.role) as string;
    const adapter = params.adapter ?? current.adapter;
    if (!(AGENT_ADAPTERS as readonly string[]).includes(adapter)) {
      throw new ValidationError(`unknown agent adapter: ${adapter}`);
    }
    const provider = params.provider ?? current.provider;
    const model = params.model ?? current.model;
    const systemPrompt =
      params.systemPrompt ??
      (getExtra(params, "system_prompt") as string | undefined) ??
      current.systemPrompt;
    const cwd = params.cwd ?? current.cwd;
    const rawPolicy =
      params.policy !== undefined
        ? params.policy
        : getExtra(params, "policy_json");
    const policyJson =
      rawPolicy !== undefined
        ? typeof rawPolicy === "string"
          ? rawPolicy
          : JSON.stringify(rawPolicy)
        : JSON.stringify(current.policy);
    const state = params.state ?? current.state;
    if (!(AGENT_STATES as readonly string[]).includes(state)) {
      throw new ValidationError(`unknown agent state: ${state}`);
    }

    const now = ctx.now();
    const result = ctx.db
      .prepare(
        `UPDATE agent SET
          node_id = ?,
          name = ?,
          role = ?,
          adapter = ?,
          provider = ?,
          model = ?,
          system_prompt = ?,
          cwd = ?,
          policy_json = ?,
          state = ?,
          updated_at = ?
        WHERE workspace_id = ? AND id = ?`,
      )
      .run(
        nodeId,
        name,
        role,
        adapter,
        provider,
        model,
        systemPrompt,
        cwd,
        policyJson,
        state,
        now,
        workspaceId,
        agentId,
      );
    if (result.changes === 0) throw new NotFoundError("agent", agentId);
    return getAgent(ctx, { workspaceId, agentId });
  });
}

export function deleteAgent(
  dbOrCtx: Db | Context,
  paramsOrWorkspaceId: AgentIdParams | string,
  maybeAgentId?: string,
): void {
  const ctx = toContext(dbOrCtx);
  let workspaceId: string;
  let agentId: string;

  if (typeof paramsOrWorkspaceId === "string") {
    workspaceId = paramsOrWorkspaceId;
    agentId = maybeAgentId ?? "";
  } else {
    workspaceId = paramsOrWorkspaceId.workspaceId;
    agentId = paramsOrWorkspaceId.agentId ?? paramsOrWorkspaceId.id ?? "";
  }

  if (!workspaceId) throw new ValidationError("workspaceId is required");
  if (!agentId) throw new ValidationError("agentId is required");

  inTransaction(ctx.db, () => {
    const result = ctx.db.prepare("DELETE FROM agent WHERE workspace_id = ? AND id = ?").run(workspaceId, agentId);
    if (result.changes === 0) throw new NotFoundError("agent", agentId);
  });
}
