import { listFiles, readFile, writeFile, gitStatus, gitDiff, gitLog } from "./fs-git.ts";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import {
  addNode, getAppState, resolveActiveWorkspaceId, setAppState, connect, createWorkspace, setWorkspaceDirectory, deleteNode, deleteWorkspace, disconnect, duplicateWorkspace, getWorkspace,
  listConnections, listNodes, listWorkspaces, renameWorkspace, setArchived, setCamera, storageUsage, updateNode,
  createAgent, deleteAgent, getAgent, listAgents, updateAgent,
  appendEvent, ForbiddenError, NotFoundError, ValidationError,
  createTask, listTasks, getTask, updateTask, deleteTask, cancelTask, createDelegationWorkflow,
  createCustomPreset, listCustomPresets, deleteCustomPreset, type CustomPreset,
  createCustomRole, listCustomRoles, deleteCustomRole, createPartitura, listPartituras, updatePartitura, deletePartitura, createAccount, listAccounts, getAccount, updateAccount, deleteAccount, setActiveAccount, CLI_LOGIN_COMMANDS,
  acquireFileLock, releaseFileLock, listFileLocks,
  readNote, writeNote, getNoteHistory, importNoteFromFile,
  DpapiEncryptor,
  platformEncryptor,
  type Context, type NodePatch, type Task as CoreTask,
} from "@calixto/core";
import type { MethodName, MethodParams, MethodResult } from "@calixto/protocol";
import { methods, DEFAULT_PRESETS, getRoleDefinition } from "@calixto/protocol";
import { noticeText, type Lang } from "@calixto/language";
import { languageFor, setLanguageKeyResolver } from "./language-service.ts";
import { cleanTuiReply } from "./reply-clean.ts";
import { PtyManager } from "./pty/manager.ts";
import { newLines } from "./pty/screen.ts";
import { summarizeUsage } from "./usage.ts";
import type { PortalBridge, PortalOp } from "./portal-bridge.ts";
import { inspectSkill, installSkill, removeSkill, skillsStatus } from "./skills.ts";
import { defaultRuntimeRegistry } from "./runtimes/registry.ts";
import { ApiRunner } from "./providers/api-runner.ts";
import { DEFAULT_PROVIDER_ORDER, buildRotation, createWorkspaceTools, runAgentLoop } from "./loop/index.ts";

export interface Services {
  readonly pty: PtyManager;
  readonly portals: PortalBridge;
  /** Execuções de `agent.loop` em andamento (para cancelar). Opcional: usos sem servidor não precisam. */
  readonly loops?: Map<string, AbortController>;
  /** Envia um evento a todos os clientes conectados (a tela). Opcional: testes e usos sem servidor não precisam. */
  readonly emit?: (event: { event: string; params: object }) => void;
}

type Handlers = {
  [M in MethodName]: (
    ctx: Context,
    params: ReturnType<(typeof methods)[M]["params"]["parse"]>,
    services: Services,
  ) => MethodResult<M> | Promise<MethodResult<M>>;
};

/** Prazo total de uma execução do agente; menor que o tempo limite do cliente (300 s) para o resultado chegar. */
const loopDeadlineMs = (): number => {
  const fromEnv = Number(process.env["CALIXTO_LOOP_DEADLINE_MS"]); // só o ambiente do daemon (testes); a interface não alcança
  return fromEnv > 0 ? fromEnv : 280_000;
};

const MAX_SCROLLBACK_JSON_BYTES = 700 * 1024;

export function truncateScrollback(text: string): { data: string; truncated: boolean } {
  if (text.length * 6 <= MAX_SCROLLBACK_JSON_BYTES) {
    return { data: text, truncated: false };
  }
  const fullJson = JSON.stringify(text);
  if (Buffer.byteLength(fullJson, "utf8") <= MAX_SCROLLBACK_JSON_BYTES) {
    return { data: text, truncated: false };
  }
  let low = 0;
  let high = text.length;
  let bestSlice = "";
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const candidate = text.slice(mid);
    const size = Buffer.byteLength(JSON.stringify(candidate), "utf8");
    if (size <= MAX_SCROLLBACK_JSON_BYTES) {
      bestSlice = candidate;
      high = mid - 1;
    } else {
      low = mid + 1;
    }
  }
  return { data: bestSlice, truncated: true };
}

// Windows: DPAPI. macOS/Linux: chaveiro do sistema (ou arquivo só do usuário, ao lado do banco) + AES-256-GCM.
const enc = process.platform === "win32" ? new DpapiEncryptor() : platformEncryptor(dirname(process.env["CALIXTO_DB"] ?? join(homedir(), ".calixto", "calixto.db")));
// A tradução por NVIDIA/Groq/Google usa as mesmas chaves do cofre de contas que o Assistente.
setLanguageKeyResolver((ctx, provider) => new ApiRunner(ctx, enc).resolveApiKey(provider));

function formatTaskForWire(t: CoreTask) {
  return {
    id: t.id,
    workspaceId: t.workspaceId,
    parentId: t.parentId,
    title: t.title,
    description: t.description,
    instructions: t.instructions,
    acceptanceCriteria: t.acceptanceCriteria,
    relevantFiles: [...t.relevantFiles],
    status: t.status,
    agentId: t.assignedAgentId ?? t.assigneeId,
    assigneeId: t.assigneeId,
    assignedAgentId: t.assignedAgentId,
    stage: t.stage,
    retryCount: t.retryCount,
    maxRetries: t.maxRetries,
    dependencies: [...t.dependencies],
    result: t.errorMessage ? null : JSON.stringify(t.results),
    results: t.results,
    errors: [...t.errors],
    errorMessage: t.errorMessage,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
  };
}

/**
 * Waits for the agent behind a terminal to answer: its rendered screen first changes, then stays unchanged for a quiet
 * period. Returns the lines that were not on screen before the prompt. `settled` is false if the timeout hit first.
 */
async function waitForAnswer(
  pty: PtyManager,
  workspaceId: string,
  terminalId: string,
  before: string[],
  timeoutMs: number,
  quietMs = 3000,
  alreadyChanged = false,
): Promise<{ text: string; settled: boolean }> {
  const started = Date.now();
  let last = pty.screen(workspaceId, terminalId);
  let lastChange = Date.now();
  let changed = alreadyChanged;
  const result = (settled: boolean) => ({ text: newLines(before, last).join("\n").trim(), settled });
  while (Date.now() - started < timeoutMs) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    const now = pty.screen(workspaceId, terminalId);
    if (now.join("\n") !== last.join("\n")) {
      last = now;
      lastChange = Date.now();
      changed = true;
    } else if (changed && Date.now() - lastChange >= quietMs) {
      return result(true);
    }
  }
  return result(false);
}

const REPORT_QUIET_MS = Number(process.env["CALIXTO_REPORT_QUIET_MS"]) || 8000;
const REPORT_MAX_MS = 30 * 60_000;
const REPORT_MAX_CHARS = 3000;

/** Pedidos em que o orquestrador não ficou esperando: um aviso por (agente, orquestrador); pedidos novos entram no mesmo aviso. */
const reportWatchers = new Map<string, string[]>();

/** O agente que roda neste terminal (ou undefined: terminal comum/shell). */
function agentOfTerminal(ctx: Context, workspaceId: string, terminalId: string | null | undefined): { name: string; model: string } | undefined {
  if (!terminalId) return undefined;
  const node = listNodes(ctx, workspaceId).find(
    (n) => n.payload && typeof n.payload === "object" && "terminalId" in n.payload && String((n.payload as { terminalId: unknown }).terminalId) === terminalId,
  );
  if (!node) return undefined;
  const agent = listAgents(ctx, workspaceId).find((a) => a.nodeId === node.id);
  return agent ? { name: agent.name, model: agent.model } : undefined;
}

function terminalIdOfNode(ctx: Context, workspaceId: string, nodeId: string | undefined): string | null {
  if (!nodeId) return null;
  const payload = listNodes(ctx, workspaceId).find((n) => n.id === nodeId)?.payload;
  return payload && typeof payload === "object" && "terminalId" in payload ? String((payload as { terminalId: unknown }).terminalId) : null;
}

/**
 * O orquestrador mandou a tarefa e não esperou a resposta (--async, ou o tempo acabou): quando o agente termina, o próprio
 * daemon escreve o resultado no terminal do orquestrador e fecha a tarefa. Não depende do agente lembrar de avisar nem de
 * existir uma conexão no sentido agente→orquestrador. Se o terminal do orquestrador sumiu, fica no registro de eventos.
 */
function reportBackWhenDone(
  ctx: Context,
  s: Services,
  o: { workspaceId: string; taskId: string; targetName: string; targetTerminalId: string; fromTerminalId: string; before: string[]; prompt: string; sent?: string; changed: boolean },
): void {
  const key = `${o.targetTerminalId}>${o.fromTerminalId}`;
  const open = reportWatchers.get(key);
  if (open) {
    open.push(o.taskId);
    return;
  }
  const taskIds = [o.taskId];
  reportWatchers.set(key, taskIds);
  void (async () => {
    let text = "";
    let settled = false;
    try {
      ({ text, settled } = await waitForAnswer(s.pty, o.workspaceId, o.targetTerminalId, o.before, REPORT_MAX_MS, REPORT_QUIET_MS, o.changed));
    } catch {
      text = "";
    } finally {
      reportWatchers.delete(key);
    }
    const done = settled && text.length > 0;
    for (const id of taskIds) {
      try {
        updateTask(ctx, { workspaceId: o.workspaceId, taskId: id, status: done ? "completed" : "failed", results: { reply: text } } as never);
      } catch {
        // tarefa apagada no meio do caminho
      }
    }
    let shown = text.length > REPORT_MAX_CHARS ? `…${text.slice(-REPORT_MAX_CHARS)}` : text;
    // Language Engine: o resultado vem no idioma de trabalho de quem produziu e o aviso vai para o orquestrador no idioma
    // DELE. Desligado (padrão) ou sem idiomas definidos, nada muda: o texto sai exatamente como sempre saiu.
    let noticeLang: Lang | null = null;
    try {
      const svc = languageFor(ctx);
      const toAgent = agentOfTerminal(ctx, o.workspaceId, o.fromTerminalId);
      const fromAgent = agentOfTerminal(ctx, o.workspaceId, o.targetTerminalId) ?? { name: o.targetName };
      if (done) {
        // só a resposta vai ao tradutor (sem o eco da pergunta nem as linhas de status do agente); sem tradução, o texto fica como veio
        const rel = await svc.relay(cleanTuiReply(shown, o.sent ?? o.prompt), fromAgent, toAgent);
        if (rel.translated) shown = rel.text;
      }
      noticeLang = svc.noticeLang(toAgent);
    } catch {
      noticeLang = null; // falha do motor nunca impede o aviso
    }
    const task60 = o.prompt.slice(0, 60);
    const message =
      noticeLang && noticeLang !== "pt"
        ? `${noticeText(done ? "task-done" : "task-stopped", noticeLang, { name: o.targetName, task: task60 })}${done ? `\n${shown}` : ""}`
        : done
          ? `[Calixto] "${o.targetName}" terminou a tarefa "${task60}". Resultado:\n${shown}`
          : `[Calixto] "${o.targetName}" parou sem concluir a tarefa "${task60}" (sem resposta nova ou terminal encerrado). Veja: calixto check "${o.targetName}"`;
    let delivered = false;
    try {
      await s.pty.deliverPrompt(o.workspaceId, o.fromTerminalId, message);
      delivered = true;
    } catch {
      // orquestrador fechado
    }
    try {
      appendEvent(ctx, {
        workspaceId: o.workspaceId,
        kind: delivered ? "agent.report" : "agent.report.undelivered",
        actor: o.targetName,
        payload: { taskIds, done },
      });
    } catch {
      // daemon encerrando: o banco já fechou
    }
  })().catch(() => undefined);
}

/** O nó precisa existir e ser um portal; senão o pedido nem chega ao app. */
function portalNode(ctx: Context, workspaceId: string, nodeId: string) {
  const node = listNodes(ctx, workspaceId).find((n) => n.id === nodeId);
  if (!node) throw new NotFoundError("node", nodeId);
  if (node.kind !== "file" || (node.payload as { type?: string } | null)?.type !== "portal") throw new ValidationError("este nó não é um portal");
  return node;
}

/** Pasta que precisa existir e ser uma pasta de verdade (projeto novo ou troca de pasta). */
function assertDirectory(directory: string): void {
  if (!(existsSync(directory) && statSync(directory).isDirectory())) {
    throw new ValidationError("directory does not exist or is not a folder");
  }
}

/**
 * Raiz da árvore de arquivos e do git de um projeto = a pasta do projeto. Nunca o diretório atual do daemon (que não é
 * de ninguém): sem pasta definida, ou com a pasta apagada, o erro diz isso e a interface oferece escolher uma.
 */
function projectRoot(ctx: Context, workspaceId: string): string {
  const dir = (getWorkspace(ctx, workspaceId).settings as { directory?: unknown } | null)?.directory;
  if (typeof dir !== "string" || dir.length === 0) throw new ValidationError("NO_PROJECT_DIRECTORY: este projeto ainda não tem uma pasta definida");
  if (!(existsSync(dir) && statSync(dir).isDirectory())) throw new ValidationError(`PROJECT_DIRECTORY_MISSING: a pasta do projeto não existe mais (${dir})`);
  return dir;
}

export const handlers: Handlers = {
  ping: () => ({ pong: true }),

  "workspace.create": (ctx, p) => {
    if (p.directory !== undefined) assertDirectory(p.directory);
    return createWorkspace(ctx, p.name, "user", p.directory !== undefined ? { directory: p.directory } : {});
  },
  "workspace.list": (ctx, p) =>
    listWorkspaces(ctx, {
      ...(p.query !== undefined ? { query: p.query } : {}),
      ...(p.includeArchived !== undefined ? { includeArchived: p.includeArchived } : {}),
    }),
  "workspace.get": (ctx, p) => getWorkspace(ctx, p.workspaceId),
  "workspace.rename": (ctx, p) => renameWorkspace(ctx, p.workspaceId, p.name),
  "workspace.setDirectory": (ctx, p) => {
    assertDirectory(p.directory);
    return setWorkspaceDirectory(ctx, p.workspaceId, p.directory);
  },
  "workspace.setArchived": (ctx, p) => setArchived(ctx, p.workspaceId, p.archived),
  "workspace.duplicate": (ctx, p) => duplicateWorkspace(ctx, p.workspaceId),
  "workspace.delete": async (ctx, p, s) => {
    await s.pty.killWorkspace(p.workspaceId);
    deleteWorkspace(ctx, p.workspaceId);
    return {};
  },
  "workspace.setCamera": (ctx, p) => {
    setCamera(ctx, p.workspaceId, { x: p.x, y: p.y, zoom: p.zoom });
    return {};
  },
  "workspace.storageUsage": (ctx, p) => storageUsage(ctx, p.workspaceId),
  "usage.summary": () => summarizeUsage(),
  "skills.inspect": (_ctx, p) => inspectSkill(p.source),
  "skills.status": () => skillsStatus(),
  "skills.install": (_ctx, p) => installSkill(p.source, p.target),
  "skills.remove": (_ctx, p) => removeSkill(p.name, p.target),

  "appState.get": (ctx, p) => ({ value: getAppState(ctx, p.key) }),
  "appState.set": (ctx, p) => {
    setAppState(ctx, p.key, p.value);
    return {};
  },
  "appState.resolveActiveWorkspace": (ctx) => ({ workspaceId: resolveActiveWorkspaceId(ctx) }),

  "node.add": (ctx, p) =>
    addNode(ctx, p.workspaceId, {
      kind: p.kind, x: p.x, y: p.y, w: p.w, h: p.h,
      ...(p.z !== undefined ? { z: p.z } : {}),
      ...(p.payload !== undefined ? { payload: p.payload } : {}),
    }),
  "node.list": (ctx, p) => listNodes(ctx, p.workspaceId),
  "node.update": (ctx, p) => updateNode(ctx, p.workspaceId, p.nodeId, definedOnly(p.patch) as NodePatch),
  "node.delete": (ctx, p) => {
    deleteNode(ctx, p.workspaceId, p.nodeId);
    return {};
  },

  "connection.create": (ctx, p) =>
    connect(ctx, p.workspaceId, {
      from: p.from, to: p.to, kind: p.kind,
      ...(p.directed !== undefined ? { directed: p.directed } : {}),
      ...(p.policy !== undefined ? { policy: p.policy } : {}),
    }),
  "connection.list": (ctx, p) => listConnections(ctx, p.workspaceId),
  "connection.delete": (ctx, p) => {
    disconnect(ctx, p.workspaceId, p.connectionId);
    return {};
  },

  "terminal.create": (_ctx, p, s) =>
    s.pty.create(p.workspaceId, {
      ...(p.shell !== undefined ? { shell: p.shell } : {}),
      ...(p.cols !== undefined ? { cols: p.cols } : {}),
      ...(p.rows !== undefined ? { rows: p.rows } : {}),
      ...(p.command !== undefined ? { command: p.command } : {}),
      ...(p.cwd !== undefined ? { cwd: p.cwd } : {}),
      ...(p.distro !== undefined ? { distro: p.distro } : {}),
    }),
  "terminal.list": (_ctx, p, s) => s.pty.list(p.workspaceId),
  "terminal.write": (_ctx, p, s) => {
    s.pty.write(p.workspaceId, p.terminalId, p.data);
    return {};
  },
  "terminal.instruct": async (ctx, p, s) => {
    const agent = agentOfTerminal(ctx, p.workspaceId, p.terminalId);
    let text = p.text;
    let translated = false;
    let fallbackReason: string | null = null;
    try {
      const r = await languageFor(ctx).outbound(p.text, agent);
      // instrução do Calixto nunca é bloqueada por orçamento: só usa a versão do motor se ela existir e não houver bloqueio
      if (r && r.budget?.allowed !== false) {
        text = r.text;
        translated = r.translated;
        fallbackReason = r.fallbackReason;
      }
    } catch {
      text = p.text; // falha do motor: o agente recebe o texto original
    }
    s.pty.write(p.workspaceId, p.terminalId, text);
    await new Promise((resolve) => setTimeout(resolve, 600)); // TUIs (Claude, agy) tratam texto + Enter juntos como colagem
    s.pty.write(p.workspaceId, p.terminalId, "\r");
    return { translated, fallbackReason };
  },
  "terminal.resize": (_ctx, p, s) => {
    s.pty.resize(p.workspaceId, p.terminalId, p.cols, p.rows);
    return {};
  },
  "terminal.screen": (_ctx, p, s) => ({ lines: s.pty.screen(p.workspaceId, p.terminalId) }),
  "terminal.kill": async (_ctx, p, s) => {
    await s.pty.kill(p.workspaceId, p.terminalId);
    return {};
  },
  "terminal.scrollback": (_ctx, p, s) => {
    const full = s.pty.scrollback(p.workspaceId, p.terminalId);
    return truncateScrollback(full);
  },

  "agent.create": (ctx, p) => createAgent(ctx, p),
  "agent.get": (ctx, p) => getAgent(ctx, { workspaceId: p.workspaceId, agentId: p.agentId }),
  "agent.list": (ctx, p) => listAgents(ctx, p.workspaceId),
  "agent.update": (ctx, p) => updateAgent(ctx, p),
  "agent.delete": (ctx, p) => {
    deleteAgent(ctx, p.workspaceId, p.agentId);
    return {};
  },
  "agent.ask": async (ctx, p, s) => {
    const agents = listAgents(ctx, p.workspaceId);
    const targetAgent = agents.find((a) => a.id === p.target || a.name === p.target || a.nodeId === p.target);
    const targetNodeId = targetAgent ? targetAgent.nodeId : p.target;

    let fromNodeId = p.fromNodeId;
    if (!fromNodeId && p.fromAgentId) {
      const callerAgent = agents.find((a) => a.id === p.fromAgentId || a.name === p.fromAgentId);
      fromNodeId = callerAgent ? callerAgent.nodeId : undefined;
    }

    if (fromNodeId && targetNodeId) {
      const conns = listConnections(ctx, p.workspaceId);
      const isConnected = conns.some(
        (c) =>
          c.kind === "comm" &&
          ((c.from === fromNodeId && c.to === targetNodeId) ||
           (!c.directed && c.from === targetNodeId && c.to === fromNodeId) ||
           (c.from === fromNodeId && c.to === targetNodeId)),
      );
      if (!isConnected) {
        appendEvent(ctx, {
          workspaceId: p.workspaceId,
          kind: "agent.ask.rejected",
          actor: p.fromAgentId ?? fromNodeId,
          payload: { target: p.target, reason: "NOT_CONNECTED" },
        });
        throw new ForbiddenError(`Agente não possui conexão 'comm' para ${p.target}`);
      }
    }

    const nodes = listNodes(ctx, p.workspaceId);
    const conns = listConnections(ctx, p.workspaceId);

    // Find connected 'ref' notes to enrich context
    const refNotes = conns
      .filter((c) => c.kind === "ref" && (c.to === targetNodeId || (!c.directed && c.from === targetNodeId)))
      .map((c) => nodes.find((n) => n.id === (c.to === targetNodeId ? c.from : c.to) && n.kind === "note"))
      .filter(Boolean);

    let finalPrompt = p.prompt;
    let enriched = false;
    if (refNotes.length > 0) {
      enriched = true;
      const contextBlocks = refNotes.map((n: any) => {
        const text = n.payload?.text || n.payload?.content || "";
        const title = n.payload?.title || n.payload?.name || "Nota de Referência";
        return `[Contexto - ${title}]:\n${text}`;
      }).join("\n\n");
      finalPrompt = `${contextBlocks}\n\n[Tarefa]:\n${p.prompt}`;
    }

    let status: "completed" | "failed" | "pending" = "failed";
    let reply = `Agente '${p.target}' não tem terminal ativo: nada foi entregue. Recrute-o de novo ou abra um terminal para ele.`;
    const targetNode = nodes.find((n) => n.id === targetNodeId);
    const termId =
      targetNode?.payload && typeof targetNode.payload === "object" && "terminalId" in targetNode.payload
        ? String((targetNode.payload as any).terminalId)
        : null;
    // A tela anima este pedido nos fios. Os eventos saem nos pontos em que as coisas ACONTECEM; falha ao emitir nunca afeta o pedido.
    const commId = randomUUID();
    const comm = (phase: "sending" | "processing" | "done" | "pending" | "failed"): void => {
      try {
        s.emit?.({ event: "agent.comm", params: { workspaceId: p.workspaceId, commId, fromNodeId: fromNodeId ?? null, toNodeId: targetNodeId, phase } });
      } catch {
        // só visual
      }
    };
    comm(termId ? "sending" : "failed");
    let askBefore: string[] = [];
    let askChanged = false;
    // Calixto Language Engine: traduz/otimiza só o que vai ao agente. O original continua em `finalPrompt`
    // (e é o que a tarefa registra). Desligado por padrão: sem configuração, nada muda.
    const langSvc = languageFor(ctx);
    const agentRef = targetAgent ? { name: targetAgent.name, model: targetAgent.model } : undefined;
    let outLang: Awaited<ReturnType<typeof langSvc.outbound>> = null;
    try {
      outLang = await langSvc.outbound(finalPrompt, agentRef);
    } catch {
      outLang = null; // falha do motor nunca impede o terminal de funcionar
    }
    const blockedByBudget = outLang?.budget?.allowed === false;
    const promptToSend = outLang && !blockedByBudget ? outLang.text : finalPrompt;
    let translatedReply: string | null = null;
    let cleanedOriginal = "";
    if (blockedByBudget) {
      reply = `O orçamento de tokens de '${p.target}' acabou: nada foi enviado. Aumente o limite nas configurações de idioma.`;
      if (termId) comm("failed");
    }
    if (termId && !blockedByBudget) {
      try {
        const before = s.pty.screen(p.workspaceId, termId);
        askBefore = before;
        await s.pty.deliverPrompt(p.workspaceId, termId, promptToSend);
        comm("processing");
        const answer = await waitForAnswer(s.pty, p.workspaceId, termId, before, p.timeoutMs ?? 120_000);
        // An empty "answer" means nothing new was drawn (agent stuck on a dialog, or not listening): never report success.
        status = answer.settled && answer.text ? "completed" : "pending";
        comm(status === "completed" ? "done" : "pending");
        askChanged = answer.text.length > 0;
        if (answer.text) {
          try {
            // só a RESPOSTA vai ao tradutor: sem o eco da pergunta nem as linhas de status da interface do agente
            const forTranslation = cleanTuiReply(answer.text, promptToSend);
            const inLang = await langSvc.inbound(forTranslation, agentRef);
            if (inLang?.translated) {
              translatedReply = inLang.text;
              cleanedOriginal = forTranslation;
            }
          } catch {
            translatedReply = null; // sem tradução: o usuário vê a resposta original
          }
        }
        reply = answer.text || `O agente '${p.target}' não mostrou nada novo. Veja o que ele exibe com: check "${p.target}" (pode estar aguardando uma confirmação, como "confiar nesta pasta").`;
      } catch (error) {
        comm("failed");
        reply = `Falha ao entregar ao terminal de '${p.target}': ${error instanceof Error ? error.message : "erro desconhecido"}`;
      }
    }

    const taskId = ctx.newId();
    try {
      createTask(ctx, {
        id: taskId,
        workspaceId: p.workspaceId,
        title: p.prompt.length > 80 ? p.prompt.slice(0, 77) + "..." : p.prompt,
        description: finalPrompt,
        instructions: p.prompt,
        assignedAgentId: targetAgent ? targetAgent.id : null,
        assigneeId: targetAgent ? targetAgent.id : null,
        status: status === "completed" ? "completed" : status === "pending" ? "in_progress" : "failed",
        stage: "consolidation",
      });
    } catch {
      // ignore
    }
    appendEvent(ctx, {
      workspaceId: p.workspaceId,
      kind: "agent.ask",
      actor: p.fromAgentId ?? fromNodeId ?? "user",
      taskId,
      payload: { target: p.target, prompt: p.prompt, enriched },
    });
    // Quem pediu não recebeu o resultado nesta chamada (assíncrono ou tempo esgotado): o daemon avisa quando o agente terminar.
    const fromTerminalId = terminalIdOfNode(ctx, p.workspaceId, fromNodeId);
    if (status === "pending" && termId && fromTerminalId && fromTerminalId !== termId) {
      reportBackWhenDone(ctx, s, { workspaceId: p.workspaceId, taskId, targetName: targetAgent?.name ?? p.target, targetTerminalId: termId, fromTerminalId, before: askBefore, prompt: p.prompt, sent: promptToSend, changed: askChanged });
    }
    return {
      taskId,
      status,
      reply: translatedReply ?? reply,
      ...(outLang || translatedReply !== null
        ? {
            language: {
              sentToAgent: promptToSend,
              promptTranslated: Boolean(outLang?.translated),
              promptOptimized: Boolean(outLang?.optimized),
              providerId: outLang?.providerId ?? null,
              fallbackReason: outLang?.fallbackReason ?? null,
              tokensBefore: outLang?.tokens.before ?? 0,
              tokensAfter: outLang?.tokens.after ?? 0,
              replyTranslated: translatedReply !== null,
              ...(translatedReply !== null ? { replyOriginal: cleanedOriginal || reply } : {}),
            },
          }
        : {}),
    };
  },
  "agent.check": (ctx, p, s) => {
    const ag = getAgent(ctx, { workspaceId: p.workspaceId, agentId: p.agentId });
    const nodes = listNodes(ctx, p.workspaceId);
    const targetNode = nodes.find((n) => n.id === ag.nodeId);
    const termId = targetNode?.payload && typeof targetNode.payload === "object" && "terminalId" in targetNode.payload
      ? String((targetNode.payload as any).terminalId)
      : null;
    let output: string | undefined = undefined;
    if (termId) {
      try {
        output = s.pty.screen(p.workspaceId, termId).slice(-40).join("\n");
      } catch {
        // ignore
      }
    }
    return {
      agentId: ag.id,
      state: ag.state,
      activeTaskId: null,
      output,
    };
  },

  "preset.list": (ctx) => [...DEFAULT_PRESETS, ...listCustomPresets(ctx).map(presetFromCustom)],
  "preset.create": (ctx, p) => presetFromCustom(createCustomPreset(ctx, definedOnly(p) as any)),
  "preset.delete": (ctx, p) => {
    deleteCustomPreset(ctx, p.id);
    return {};
  },

  "language.settings.get": (ctx) => ({ settings: { ...languageFor(ctx).settings() } }),
  "language.settings.set": (ctx, p) => ({ settings: { ...languageFor(ctx).setSettings(p.settings) } }),
  "language.metrics": (ctx) => {
    const e = languageFor(ctx).engine;
    return { snapshot: { ...e.metrics.snapshot(), cache: e.cache.stats() }, recent: e.metrics.recent(100).map((x) => ({ ...x })) };
  },
  "language.preview": async (ctx, p) => {
    const svc = languageFor(ctx);
    const agent = p.agentName ? { name: p.agentName } : undefined;
    const r = await svc.preview(p.text, p.direction ?? "outbound", agent);
    return { result: { ...r } };
  },
  "preset.detect": async (_ctx, p) => {
    const rawCmd = p.command.trim();
    if (!/^[a-zA-Z0-9._-]+$/.test(rawCmd)) {
      return { available: false, path: null };
    }
    return new Promise((resolve) => {
      execFile("where.exe", [rawCmd], { timeout: 3000 }, (err, stdout) => {
        if (err || !stdout) {
          resolve({ available: false, path: null });
        } else {
          const firstLine = stdout.trim().split(/\r?\n/)[0]?.trim() || null;
          resolve({ available: Boolean(firstLine), path: firstLine });
        }
      });
    });
  },

  // Só as responsabilidades que o usuário criou: nada vem pronto (os papéis embutidos ficam para `role.get`/tarefas).
  "role.list": (ctx) => [
    ...listCustomRoles(ctx).map((r) => ({
      custom: true,
      id: r.id,
      name: r.name,
      description: r.description,
      responsibilities: [],
      systemPrompt: r.systemPrompt,
      scopeLimits: [],
      completionCriteria: [],
      deliverablesFormat: "",
      allowedTools: [],
      communicationRules: [],
    })),
  ],
  "partitura.create": (ctx, p) => createPartitura(ctx, p as any) as any,
  "partitura.list": (ctx) => listPartituras(ctx) as any,
  "partitura.update": (ctx, p) => updatePartitura(ctx, definedOnly(p) as any) as any,
  "partitura.delete": (ctx, p) => {
    deletePartitura(ctx, p.id);
    return {};
  },
  "role.create": (ctx, p) => {
    const r = createCustomRole(ctx, definedOnly(p) as any);
    return { id: r.id, name: r.name, description: r.description, systemPrompt: r.systemPrompt };
  },
  "role.delete": (ctx, p) => {
    deleteCustomRole(ctx, p.id);
    return {};
  },
  "role.get": (_ctx, p) => getRoleDefinition(p.role),

  // Tasks & Multi-Agent Coordination Handlers
  "task.create": (ctx, p) => {
    const created = createTask(ctx, definedOnly({
      workspaceId: p.workspaceId,
      assignedAgentId: p.assigneeId ?? p.agentId,
      parentId: p.parentId,
      title: p.title,
      description: p.description,
      instructions: p.instructions,
      stage: p.stage as any,
      dependencies: p.dependencies,
      maxRetries: p.maxRetries,
    }) as any);
    return formatTaskForWire(created);
  },

  "task.list": (ctx, p) => {
    const tasks = listTasks(ctx, definedOnly({
      workspaceId: p.workspaceId,
      status: p.status,
      stage: p.stage as any,
      assignedAgentId: p.assigneeId ?? p.agentId,
      parentId: p.parentId,
    }) as any);
    return tasks.map(formatTaskForWire);
  },

  "task.get": (ctx, p) => {
    const t = getTask(ctx, p.workspaceId, p.taskId);
    return formatTaskForWire(t);
  },

  "task.update": (ctx, p) => {
    const updated = updateTask(ctx, definedOnly({
      workspaceId: p.workspaceId,
      taskId: p.taskId,
      patch: p.patch,
      status: p.status,
      stage: p.stage as any,
      results: p.results,
      errorMessage: p.errorMessage,
    }) as any);
    return formatTaskForWire(updated);
  },

  "task.delete": (ctx, p) => {
    deleteTask(ctx, { workspaceId: p.workspaceId, taskId: p.taskId });
    return {};
  },

  "task.cancel": (ctx, p) => {
    const cancelled = cancelTask(ctx, p.workspaceId, p.taskId);
    return formatTaskForWire(cancelled);
  },

  "task.workflow": (ctx, p) => {
    const flow = createDelegationWorkflow(ctx, p.workspaceId, definedOnly({
      title: p.title,
      description: p.description,
      leaderAgentId: p.leaderAgentId,
      developerAgentId: p.developerAgentId,
      qaAgentId: p.qaAgentId,
      reviewerAgentId: p.reviewerAgentId,
    }) as any);
    return {
      rootTask: formatTaskForWire(flow.rootTask),
      subtasks: flow.subtasks.map(formatTaskForWire),
    };
  },

  // Account Management Handlers
  "account.create": (ctx, p) => {
    const acc = createAccount(ctx, definedOnly(p) as any, enc);
    return acc;
  },

  "account.list": (ctx, p) => {
    return listAccounts(ctx, p.provider);
  },

  "account.get": (ctx, p) => {
    return getAccount(ctx, p.id);
  },

  "account.update": (ctx, p) => {
    return updateAccount(ctx, definedOnly(p) as any, enc);
  },

  "account.delete": (ctx, p) => {
    deleteAccount(ctx, p.id, enc);
    return {};
  },

  "account.setActive": (ctx, p) => {
    return setActiveAccount(ctx, p.id);
  },

  "account.triggerLogin": (_ctx, p) => {
    const provider = p.provider.toLowerCase();
    const cmd = CLI_LOGIN_COMMANDS[provider];
    if (!cmd) {
      throw new NotFoundError("login command for provider", p.provider);
    }
    return cmd;
  },

  // File Lock Handlers
  "fileLock.acquire": (ctx, p) => {
    return acquireFileLock(ctx, definedOnly(p) as any);
  },

  "fileLock.release": (ctx, p) => {
    const ok = releaseFileLock(ctx, p.workspaceId, p.filePath, p.agentId);
    return { ok };
  },

  "notify.send": () => ({}),
  "fileLock.list": (ctx, p) => {
    return listFileLocks(ctx, p.workspaceId);
  },

  // Note Handlers
  "note.read": (ctx, p) => {
    return readNote(ctx, p.workspaceId, p.noteId, p.actor ?? "user");
  },

  "note.write": (ctx, p) => {
    return writeNote(ctx, p.workspaceId, p.noteId, p.content, p.actor ?? "user");
  },

  "note.history": (ctx, p) => {
    return getNoteHistory(ctx, p.workspaceId, p.noteId);
  },

  "note.import": (ctx, p) => {
    return importNoteFromFile(ctx, p.workspaceId, p.filePath, p.actor ?? "user");
  },

  // Execution Runtimes Handlers
  "runtime.list": async () => {
    return (await defaultRuntimeRegistry.list()).map((r) => ({ ...r, capabilities: [...r.capabilities], limitations: [...r.limitations] }));
  },

  "runtime.detect": async (_ctx, p) => {
    return await defaultRuntimeRegistry.detect(p.runtime);
  },

  // AI Provider Direct API Execution Handler
  "provider.execute": async (ctx, p) => {
    const runner = new ApiRunner(ctx, enc);
    return await runner.execute(definedOnly(p) as any);
  },

  // Agente com ferramentas somente leitura, confinadas ao projeto do workspace (ver loop/).
  "agent.loop": async (ctx, p, s) => {
    const runner = new ApiRunner(ctx, enc);
    const model = buildRotation(p.providers ?? DEFAULT_PROVIDER_ORDER, (provider) => runner.resolveApiKey(provider));
    const tools = createWorkspaceTools(projectRoot(ctx, p.workspaceId));
    // Cancelável (agent.cancel / fim do daemon) e com prazo total: se a tela desistir, o loop não segue rodando sozinho.
    const control = new AbortController();
    const key = p.runId ? `${p.workspaceId}:${p.runId}` : null;
    if (key && s.loops) {
      if (s.loops.has(key)) throw new ValidationError("já existe uma execução com este runId");
      s.loops.set(key, control);
    }
    let result;
    try {
      result = await runAgentLoop({
        model,
        tools,
        prompt: p.prompt,
        signal: AbortSignal.any([control.signal, AbortSignal.timeout(loopDeadlineMs())]),
        ...(p.maxTurns === undefined ? {} : { maxTurns: p.maxTurns }),
      });
    } finally {
      if (key) s.loops?.delete(key);
    }
    appendEvent(ctx, {
      workspaceId: p.workspaceId,
      kind: "agent.loop",
      actor: "agent",
      payload: { status: result.status, turns: result.turns, models: result.models, tools: result.toolLog.map((t) => ({ tool: t.tool, ok: t.ok, refusedReason: t.refusedReason ?? null })) },
    });
    return { ...result, models: [...result.models], toolLog: result.toolLog.map((t) => ({ ...t })) };
  },

  "agent.cancel": async (_ctx, p, s) => {
    const run = s.loops?.get(`${p.workspaceId}:${p.runId}`);
    run?.abort();
    return { cancelled: run !== undefined };
  },

  // File Explorer & Git Handlers (Parte J - Requirements 31 & 32)
  "file.list": async (ctx, p) => listFiles(projectRoot(ctx, p.workspaceId), p.path),
  "file.read": async (ctx, p) => readFile(projectRoot(ctx, p.workspaceId), p.path, p.maxBytes),
  "file.write": async (ctx, p) => writeFile(projectRoot(ctx, p.workspaceId), p.path, p.content),

  "git.status": async (ctx, p) => gitStatus(projectRoot(ctx, p.workspaceId), p.path),
  "git.diff": async (ctx, p) => gitDiff(projectRoot(ctx, p.workspaceId), p.path, p.file),
  "git.log": async (ctx, p) => gitLog(projectRoot(ctx, p.workspaceId), p.path, p.maxCount),

  // Portais: o navegador de verdade vive no app; o daemon pede e espera a resposta (ver portal-bridge.ts).
  "portal.navigate": async (ctx, p, s) => {
    const node = portalNode(ctx, p.workspaceId, p.nodeId);
    const res = (await s.portals.request({ op: "navigate", nodeId: p.nodeId, url: p.url })) as { url: string; title: string; status: number };
    updateNode(ctx, p.workspaceId, p.nodeId, { payload: { ...(node.payload as Record<string, unknown>), url: res.url } });
    appendEvent(ctx, { workspaceId: p.workspaceId, kind: "portal.navigate", actor: "agent", payload: { nodeId: p.nodeId, url: res.url } });
    return { nodeId: p.nodeId, url: res.url, title: res.title, status: res.status };
  },
  "portal.getAccessibilityTree": async (ctx, p, s) => {
    portalNode(ctx, p.workspaceId, p.nodeId);
    const res = (await s.portals.request({ op: "tree", nodeId: p.nodeId })) as { url: string; tree: unknown };
    return { nodeId: p.nodeId, url: res.url, tree: res.tree };
  },
  "portal.action": async (ctx, p, s) => {
    portalNode(ctx, p.workspaceId, p.nodeId);
    let op: PortalOp;
    switch (p.action) {
      case "click":
        if (p.text) op = { op: "click", nodeId: p.nodeId, text: p.text };
        else if (p.selector) op = { op: "click", nodeId: p.nodeId, selector: p.selector };
        else throw new ValidationError("informe o seletor CSS ou o texto do elemento");
        break;
      case "fill":
        if (!p.selector) throw new ValidationError("informe o seletor CSS do elemento");
        if (p.value === undefined) throw new ValidationError("informe o valor a preencher");
        op = { op: "fill", nodeId: p.nodeId, selector: p.selector, value: p.value };
        break;
      case "press":
        if (!p.key) throw new ValidationError("informe a tecla (Enter, Tab, Escape, ArrowDown...)");
        op = { op: "press", nodeId: p.nodeId, key: p.key };
        break;
      case "scroll":
        op = { op: "scroll", nodeId: p.nodeId, key: p.key ?? "down" };
        break;
      case "wait":
        if (!p.selector && !p.text) throw new ValidationError("informe o seletor ou o texto a esperar");
        op = { op: "wait", nodeId: p.nodeId, ...(p.selector ? { selector: p.selector } : {}), ...(p.text ? { text: p.text } : {}), ...(p.timeoutMs ? { timeoutMs: p.timeoutMs } : {}) };
        break;
      case "eval":
        if (!p.expression) throw new ValidationError("informe a expressão JavaScript");
        op = { op: "eval", nodeId: p.nodeId, expression: p.expression };
        break;
      default:
        op = { op: "cancel", nodeId: p.nodeId };
    }
    const res = (await s.portals.request(op)) as { message?: string; data?: unknown };
    appendEvent(ctx, { workspaceId: p.workspaceId, kind: "portal.action", actor: "agent", payload: { nodeId: p.nodeId, action: p.action, selector: p.selector } });
    return { nodeId: p.nodeId, action: p.action, success: true, message: res.message ?? "ok", ...(res.data !== undefined ? { data: res.data } : {}) };
  },
  "portal.read": async (ctx, p, s) => {
    portalNode(ctx, p.workspaceId, p.nodeId);
    const op: PortalOp =
      p.what === "text" ? { op: "text", nodeId: p.nodeId, ...(p.selector ? { selector: p.selector } : {}) }
      : p.what === "screenshot" ? { op: "screenshot", nodeId: p.nodeId, ...(p.fullPage ? { fullPage: true } : {}) }
      : p.what === "console" ? { op: "console", nodeId: p.nodeId, ...(p.clear ? { clear: true } : {}) }
      : p.what === "links" ? { op: "links", nodeId: p.nodeId }
      : { op: "elements", nodeId: p.nodeId };
    const res = (await s.portals.request(op)) as { url?: string };
    return { nodeId: p.nodeId, what: p.what, url: res.url ?? "", data: res };
  },
  // Só o app chama (o servidor recusa token de agente): entrega ao daemon a resposta de um pedido de portal.
  "portal.bridgeReply": (_ctx, p, s) => ({ delivered: s.portals.reply(p.requestId, p.ok, p.result, p.error) }),

  // System & Diagnostics (Parte M & N - Requirements 40, 41)
  "system.diagnostics": async (ctx, p, s) => {
    let gitAvailable = false;
    let gitVersion: string | null = null;
    try {
      const { stdout } = await new Promise<{ stdout: string }>((res, rej) => {
        execFile("git", ["--version"], (err, stdout) => err ? rej(err) : res({ stdout }));
      });
      gitAvailable = true;
      gitVersion = stdout.trim();
    } catch {}

    const terms = s.pty.list(p.workspaceId);
    const agents = listAgents(ctx, p.workspaceId);
    const tasks = listTasks(ctx, { workspaceId: p.workspaceId });
    const mem = Math.round(process.memoryUsage().heapUsed / 1024 / 1024);

    return {
      platform: process.platform,
      nodeVersion: process.version,
      gitAvailable,
      gitVersion,
      activeTerminals: terms.length,
      activeAgents: agents.length,
      activeTasks: tasks.length,
      memoryUsageMb: mem,
    };
  },
};

/** Preset do usuário no formato do catálogo (sem env nem segredo; o comando é executável + argumentos). */
function presetFromCustom(c: CustomPreset) {
  return {
    id: c.id,
    name: c.name,
    description: c.description,
    executable: c.executable,
    args: [...c.args],
    env: {},
    defaultCwd: "",
    defaultRole: "developer",
    requirements: { os: ["win32"], authEnv: [] },
    detectCommand: "",
    initBehavior: "interactive" as const,
    allowedConfigs: ["executable", "args"],
    isCustom: true,
  };
}

function definedOnly(object: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(object).filter(([, v]) => v !== undefined));
}

export type { MethodParams };
