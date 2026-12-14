#!/usr/bin/env node

/**
 * Calixto AI - Official CLI
 * Independent namespace and executable interface for Calixto AI agents and operators.
 * 
 * Exit Codes:
 *   0 - Success
 *   1 - Invalid arguments / syntax error / missing required env vars
 *   2 - Resource not found (agent, component, note, task)
 *   3 - Authentication / token error
 *   4 - Forbidden / permission denied (e.g. no connection wire)
 *   5 - Daemon communication failure or timeout
 */

import { existsSync } from "node:fs";
import net from "node:net";
import process from "node:process";

const pipe = process.env.CALIXTO_PIPE;
const terminalId = process.env.CALIXTO_TERMINAL_ID;
const token = process.env.CALIXTO_TOKEN;

// Secret redaction
function redact(str) {
  if (typeof str !== "string") return str;
  return str
    .replace(/sk-[a-zA-Z0-9_-]{16,}/g, "[REDACTED_API_KEY]")
    .replace(/Bearer\s+[a-zA-Z0-9._~+/-]+=*/gi, "Bearer [REDACTED]")
    .replace(/AIza[0-9A-Za-z-_]{35}/g, "[REDACTED_GOOGLE_KEY]")
    .replace(/ant-[a-zA-Z0-9_-]{20,}/g, "[REDACTED_ANTHROPIC_KEY]");
}

function exitWith(code, message) {
  if (message) {
    if (code === 0) {
      console.log(redact(message));
    } else {
      console.error(redact(message));
    }
  }
  process.exit(code);
}

// Única mensagem do CLI pensada para uma PESSOA (quem roda `calixto` num terminal comum, fora do Calixto AI), por isso é a
// única localizada. Todo o resto da saída é lido por agentes e scripts (conteúdo do terminal), então NÃO é traduzido:
// traduzir quebraria quem lê a saída. Idioma: CALIXTO_LANG, senão o idioma do sistema (LC_ALL/LC_MESSAGES/LANG); sem
// nada reconhecido, inglês (o texto de sempre).
const CLI_TEXT = {
  en: { errPrefix: "Error", missing: "Missing required environment variable(s)", hint: "This CLI tool must be executed within an Calixto agent terminal." },
  pt: { errPrefix: "Erro", missing: "Variável(is) de ambiente obrigatória(s) ausente(s)", hint: "Esta ferramenta de linha de comando precisa ser executada dentro de um terminal de agente do Calixto AI." },
  es: { errPrefix: "Error", missing: "Faltan variables de entorno obligatorias", hint: "Esta herramienta de línea de comandos debe ejecutarse dentro de un terminal de agente de Calixto AI." },
  fr: { errPrefix: "Erreur", missing: "Variable(s) d'environnement obligatoire(s) manquante(s)", hint: "Cet outil en ligne de commande doit être exécuté dans un terminal d'agent Calixto AI." },
  de: { errPrefix: "Fehler", missing: "Erforderliche Umgebungsvariable(n) fehlen", hint: "Dieses Kommandozeilenwerkzeug muss in einem Agenten-Terminal von Calixto AI ausgeführt werden." },
  ja: { errPrefix: "エラー", missing: "必要な環境変数がありません", hint: "このコマンドラインツールは Calixto AI のエージェント用ターミナル内で実行する必要があります。" },
  zh: { errPrefix: "错误", missing: "缺少必需的环境变量", hint: "此命令行工具必须在 Calixto AI 的智能体终端中运行。" },
  it: { errPrefix: "Errore", missing: "Variabili d'ambiente obbligatorie mancanti", hint: "Questo strumento da riga di comando deve essere eseguito in un terminale agente di Calixto AI." },
};
function cliLang() {
  for (const raw of [process.env.CALIXTO_LANG, process.env.LC_ALL, process.env.LC_MESSAGES, process.env.LANG]) {
    const code = String(raw ?? "").toLowerCase().split(/[._@-]/)[0];
    if (Object.hasOwn(CLI_TEXT, code)) return code;
  }
  return "en";
}
const cliText = (lang) => CLI_TEXT[lang] ?? CLI_TEXT.en;

if (!pipe || !terminalId || !token) {
  const missing = [];
  if (!pipe) missing.push("CALIXTO_PIPE");
  if (!terminalId) missing.push("CALIXTO_TERMINAL_ID");
  if (!token) missing.push("CALIXTO_TOKEN");
  const m = cliText(cliLang());
  console.error(`${m.errPrefix}: ${m.missing}: ${missing.join(", ")}`);
  console.error(m.hint);
  process.exit(1);
}

function connectToDaemon(pipePath, authToken) {
  return new Promise((resolve, reject) => {
    let nextId = 1;
    const pending = new Map();
    let buffer = "";

    const socket = net.connect(pipePath);

    socket.on("error", (err) => {
      const e = new Error(`Failed to connect to Calixto daemon at ${pipePath}: ${err.message}`);
      e.exitCode = 5;
      reject(e);
    });

    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      for (;;) {
        const newlineIdx = buffer.indexOf("\n");
        if (newlineIdx === -1) break;
        const line = buffer.slice(0, newlineIdx).trim();
        buffer = buffer.slice(newlineIdx + 1);
        if (!line) continue;

        try {
          const msg = JSON.parse(line);
          if (msg && msg.id !== undefined && pending.has(msg.id)) {
            const { resolve: reqResolve, reject: reqReject, timer } = pending.get(msg.id);
            clearTimeout(timer);
            pending.delete(msg.id);
            if (msg.ok) {
              reqResolve(msg.result);
            } else {
              const err = new Error(msg.error?.message ?? "Daemon request failed");
              err.code = msg.error?.code ?? "INTERNAL";
              if (err.code === "UNAUTHENTICATED") err.exitCode = 3;
              else if (err.code === "FORBIDDEN") err.exitCode = 4;
              else if (err.code === "NOT_FOUND") err.exitCode = 2;
              else if (err.code === "VALIDATION" || err.code === "INVALID_PARAMS") err.exitCode = 1;
              else err.exitCode = 5;
              reqReject(err);
            }
          }
        } catch {
          // ignore unparseable events
        }
      }
    });

    socket.on("close", () => {
      for (const [, { reject: reqReject, timer }] of pending) {
        clearTimeout(timer);
        const e = new Error("Daemon connection closed unexpectedly");
        e.exitCode = 5;
        reqReject(e);
      }
      pending.clear();
    });

    const request = (method, params = {}, timeoutMs = 30000) => {
      return new Promise((reqResolve, reqReject) => {
        const id = nextId++;
        const timer = setTimeout(() => {
          pending.delete(id);
          const e = new Error(`Request '${method}' timed out after ${Math.round(timeoutMs / 1000)}s`);
          e.exitCode = 5;
          reqReject(e);
        }, timeoutMs);

        pending.set(id, { resolve: reqResolve, reject: reqReject, timer });
        const line = JSON.stringify({ v: 1, id, method, params }) + "\n";
        socket.write(line);
      });
    };

    socket.once("connect", async () => {
      try {
        await request("hello", { token: authToken, clientName: "calixto-cli" });
        resolve({
          request,
          close: () => socket.destroy(),
        });
      } catch (err) {
        socket.destroy();
        err.exitCode = 3;
        reject(err);
      }
    });
  });
}

async function resolveWorkspaceId(client) {
  if (process.env.CALIXTO_WORKSPACE_ID) {
    return process.env.CALIXTO_WORKSPACE_ID;
  }
  try {
    const active = await client.request("appState.resolveActiveWorkspace", {});
    if (active && active.workspaceId) return active.workspaceId;
  } catch {}
  try {
    const list = await client.request("workspace.list", {});
    if (Array.isArray(list) && list.length > 0) return list[0].id;
  } catch {}
  throw new Error("Unable to determine active workspace ID.");
}

function parseNamedArgs(args) {
  const result = { _: [] };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      if (i + 1 < args.length && !args[i + 1].startsWith("--")) {
        result[key] = args[i + 1];
        i++;
      } else {
        result[key] = true;
      }
    } else {
      result._.push(arg);
    }
  }
  return result;
}

/** Janela em que "escreveu agora" ainda conta como trabalhando (a mesma da interface). */
const ACTIVE_WINDOW_MS = 2500;
const fmtIdle = (ms) => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : ms < 3_600_000 ? `${Math.round(ms / 60_000)} min` : `${Math.round(ms / 3_600_000)} h`);

/**
 * Estado REAL de um terminal/agente, calculado de quando o programa escreveu por último. O `state` gravado no banco nunca muda
 * sozinho (ficava "created" para sempre), então peça "está trabalhando?" a isto e não a `agent.state`.
 */
function liveStatus(node, terminals) {
  const tid = node?.payload?.terminalId;
  if (!tid) return { working: false, label: "sem terminal" };
  const t = terminals.find((x) => x.id === tid);
  if (!t) return { working: false, label: "encerrado (o terminal foi fechado)" };
  if (t.state === "exited") return { working: false, label: `encerrado (código ${t.exitCode ?? "?"})` };
  const idleMs = Date.now() - Date.parse(t.lastOutputAt || t.createdAt);
  if (idleMs < ACTIVE_WINDOW_MS) return { working: true, label: "trabalhando (escrevendo agora)" };
  return { working: false, label: `ocioso há ${fmtIdle(idleMs)} (sem saída)` };
}

/** Responsabilidade que o usuário/IA deu ao terminal; sem ela, o papel embutido do agente. */
const roleLabel = (node, agent) => node?.payload?.roleName || agent?.role || "";

// ----------------- Command Handlers -----------------

async function handleComponents(client, args) {
  const workspaceId = await resolveWorkspaceId(client);
  const parsed = parseNamedArgs(args);
  const sub = parsed._[0] || "list";

  if (sub === "list" || sub === "ls") {
    const nodes = await client.request("node.list", { workspaceId });
    const filterKind = parsed.type || parsed.kind;
    const filtered = filterKind ? nodes.filter((n) => n.kind === filterKind) : nodes;

    if (filtered.length === 0) {
      exitWith(0, "Nenhum componente encontrado no workspace.");
    }

    console.log(`Componentes no workspace (${filtered.length}):`);
    for (const n of filtered) {
      const p = n.payload || {};
      const label = p.name || p.title || p.text?.slice(0, 30) || n.kind;
      console.log(`  [${n.kind.toUpperCase()}] ${n.id} — "${label}" (pos: ${n.x}, ${n.y})`);
    }
    return;
  }

  exitWith(1, `Subcomando desconhecido: component ${sub}. Use: calixto component list [--type <kind>]`);
}

async function handleAgents(client, args) {
  const workspaceId = await resolveWorkspaceId(client);
  const parsed = parseNamedArgs(args);
  const sub = parsed._[0];

  if (!sub || sub === "list" || sub === "ls") {
    const [agents, nodes, terminals] = await Promise.all([
      client.request("agent.list", { workspaceId }),
      client.request("node.list", { workspaceId }),
      client.request("terminal.list", { workspaceId }),
    ]);
    if (agents.length === 0) {
      exitWith(0, "Nenhum agente registrado no workspace.");
    }
    console.log(`Agentes registrados (${agents.length}):`);
    for (const a of agents) {
      const node = nodes.find((n) => n.id === a.nodeId);
      console.log(`  ${a.id} — ${a.name} [${roleLabel(node, a)}] (modelo: ${a.model}, estado: ${liveStatus(node, terminals).label})`);
    }
    return;
  }

  if (sub === "get" || sub === "check") {
    const target = parsed._[1] || parsed._[0];
    if (!target) exitWith(1, "Uso: calixto agent get <id|nome>");

    const agents = await client.request("agent.list", { workspaceId });
    const match = agents.find((a) => a.id === target || a.name === target);
    if (!match) exitWith(2, `Agente '${target}' não encontrado.`);

    const res = await client.request("agent.check", { workspaceId, agentId: match.id });
    const [nodes, terminals] = await Promise.all([client.request("node.list", { workspaceId }), client.request("terminal.list", { workspaceId })]);
    const matchNode = nodes.find((n) => n.id === match.nodeId);
    const live = liveStatus(matchNode, terminals);
    if (sub === "check") {
      // estado de verdade (pelo terminal), não o `state` do banco
      const shown = matchNode?.payload?.terminalId ? live.label : res?.state || live.label; // sem terminal só existe o estado gravado
      console.log(res?.activeTaskId ? `${shown} (task: ${res.activeTaskId})` : shown);
      return;
    }

    console.log(`Agente: ${match.name} (${match.id})`);
    console.log(`Papel: ${roleLabel(matchNode, match)} | Modelo: ${match.model} | Estado: ${live.label}`);
    if (res.output) {
      console.log(`\nÚltima saída:\n${res.output}`);
    }
    return;
  }

  if (sub === "create") {
    const name = parsed.name || parsed._[1];
    if (!name) exitWith(1, "Uso: calixto agent create --name <nome> [--role <role>] [--model <model>]");

    // An agent without a terminal could not receive anything: give it a real shell (running --command, if any).
    const term = await client.request("terminal.create", {
      workspaceId,
      shell: "powershell",
      ...(parsed.command ? { command: parsed.command } : {}),
      ...(parsed.dir ? { cwd: parsed.dir } : {}),
    });
    const node = await client.request("node.add", {
      workspaceId,
      kind: "agent",
      x: 100,
      y: 100,
      w: 320,
      h: 220,
      payload: { name, terminalId: term.id },
    });

    const agent = await client.request("agent.create", {
      workspaceId,
      nodeId: node.id,
      name,
      role: parsed.role || "engineer",
      model: parsed.model || "default",
      provider: parsed.provider || "local",
    });

    exitWith(0, `Agente criado com sucesso: ${agent.name} (${agent.id})`);
  }

  if (sub === "stop" || sub === "delete") {
    const target = parsed._[1];
    if (!target) exitWith(1, "Uso: calixto agent stop <id|nome>");

    const agents = await client.request("agent.list", { workspaceId });
    const match = agents.find((a) => a.id === target || a.name === target);
    if (!match) exitWith(2, `Agente '${target}' não encontrado.`);

    const nodes = await client.request("node.list", { workspaceId });
    const node = nodes.find((n) => n.id === match.nodeId);
    if (node?.payload?.terminalId) {
      await client.request("terminal.kill", { workspaceId, terminalId: node.payload.terminalId }).catch(() => {});
    }
    await client.request("agent.delete", { workspaceId, agentId: match.id });
    exitWith(0, `Agente '${match.name}' (${match.id}) encerrado e removido.`);
  }

  exitWith(1, `Subcomando desconhecido: agent ${sub}`);
}

async function handleTasks(client, args) {
  const workspaceId = await resolveWorkspaceId(client);
  const parsed = parseNamedArgs(args);
  const sub = parsed._[0];

  if (!sub || sub === "list" || sub === "ls" || sub === "pending") {
    const filter = {};
    if (sub === "pending") filter.status = "pending";
    if (parsed.status) filter.status = parsed.status;

    const tasks = await client.request("task.list", { workspaceId, ...filter });
    if (tasks.length === 0) {
      exitWith(0, "Nenhuma tarefa encontrada.");
    }
    console.log(`Tarefas (${tasks.length}):`);
    for (const t of tasks) {
      const assignee = t.assignedAgentId || t.assigneeId || "não atribuído";
      console.log(`  [${t.status.toUpperCase()}] ${t.id} — "${t.title}" (agente: ${assignee}, estágio: ${t.stage || "intake"})`);
    }
    return;
  }

  if ((sub === "send" || sub === "ask") && parsed.batch !== undefined) {
    await handleAskBatch(client, workspaceId, parsed.batch, Math.max(1, Number(parsed.timeout) || 120));
    return;
  }

  if ((sub === "send" || sub === "ask") && parsed.raw !== undefined) {
    if (!parsed._[1]) exitWith(1, 'Uso: calixto ask "Agente" --raw "texto"');
    await handleAskRaw(client, workspaceId, parsed._[1], parsed.raw);
    return;
  }

  if (sub === "send" || sub === "ask") {
    const target = parsed._[1];
    const prompt = parsed._.slice(2).join(" ");
    if (!target || !prompt) {
      exitWith(1, "Uso: calixto task send <agente> <prompt> [--wait] [--async]");
    }

    const waitMs = Math.max(1, Number(parsed.timeout) || 120) * 1000;
    const fromNodeId = await findCallerNodeId(client, workspaceId);
    const res = await client.request(
      "agent.ask",
      {
        workspaceId,
        target,
        prompt,
        timeoutMs: parsed.async ? 1000 : waitMs,
        ...(fromNodeId ? { fromNodeId } : {}),
      },
      (parsed.async ? 1000 : waitMs) + 15000,
    );

    if (res.status === "failed") {
      console.error(res.reply);
      process.exit(5);
    }
    if (parsed.async) {
      exitWith(0, `Tarefa enviada com ID: ${res.taskId}`);
    }

    if (res.status === "pending") console.error("(o agente ainda não terminou; resposta parcial abaixo)");
    console.log(res.reply);
    return;
  }

  if (sub === "result" || sub === "get") {
    const taskId = parsed._[1];
    if (!taskId) exitWith(1, "Uso: calixto task result <taskId>");

    try {
      const task = await client.request("task.get", { workspaceId, taskId });
      console.log(`Tarefa: ${task.title} (${task.id})`);
      console.log(`Status: ${task.status} | Estágio: ${task.stage || "intake"}`);
      if (task.results && Object.keys(task.results).length > 0) {
        console.log(`Resultados:\n${JSON.stringify(task.results, null, 2)}`);
      }
      if (task.errorMessage) {
        console.error(`Erro registrado: ${task.errorMessage}`);
      }
    } catch {
      exitWith(2, `Tarefa '${taskId}' não encontrada.`);
    }
    return;
  }

  if (sub === "workflow") {
    const title = parsed.title || parsed._[1];
    const desc = parsed.desc || parsed.description || "Fluxo coordenado multi-agente";
    if (!title) {
      exitWith(1, "Uso: calixto task workflow --title <titulo> [--desc <desc>] [--leader <id>] [--dev <id>] [--qa <id>] [--reviewer <id>]");
    }

    const flow = await client.request("task.workflow", {
      workspaceId,
      title,
      description: desc,
      leaderAgentId: parsed.leader,
      developerAgentId: parsed.dev,
      qaAgentId: parsed.qa,
      reviewerAgentId: parsed.reviewer,
    });

    console.log(`Fluxo coordenado iniciado com sucesso! Tarefa raiz: ${flow.rootTask.id}`);
    console.log("Subtarefas encadeadas:");
    for (const st of flow.subtasks) {
      console.log(`  - [${st.status}] ${st.title} (${st.id})`);
    }
    return;
  }

  exitWith(1, `Subcomando desconhecido: task ${sub}`);
}

async function handleNotes(client, args, singular = false) {
  const workspaceId = await resolveWorkspaceId(client);
  const parsed = parseNamedArgs(args);
  const sub = parsed._[0] || "list";

  // Note verbs (`note create|edit|stack|delete`, name-based read/write with line numbers). The legacy plural
  // `notes read|write <id>` keeps its plain-text behaviour.
  if (["create", "edit", "stack", "unstack", "delete"].includes(sub) || (singular && ["read", "write"].includes(sub))) {
    return handleNoteExtended(client, workspaceId, parsed, singular);
  }

  if (sub === "list" || sub === "ls") {
    const nodes = await client.request("node.list", { workspaceId });
    const notes = Array.isArray(nodes) ? nodes.filter((n) => n.kind === "note") : [];
    if (notes.length === 0) {
      exitWith(0, "No notes found in workspace.");
    }
    for (const note of notes) {
      const payload = note.payload;
      const text =
        typeof payload === "object" && payload !== null && "text" in payload
          ? String(payload.text)
          : "";
      const firstLine = text.split("\n")[0]?.trim() || "(empty)";
      console.log(`- [${note.id}] ${firstLine}`);
    }
    return;
  }

  if (sub === "read") {
    const id = parsed._[1];
    if (!id) exitWith(1, "Uso: calixto notes read <id|titulo>");

    const nodes = await client.request("node.list", { workspaceId });
    const note = Array.isArray(nodes)
      ? nodes.find((n) => n.kind === "note" && (n.id === id || n.payload?.title === id || n.payload?.name === id || String(n.payload?.text || "").startsWith(id)))
      : null;

    if (!note) {
      exitWith(1, `Error: Note '${id}' not found.`);
    }

    const payload = note.payload;
    const text =
      typeof payload === "object" && payload !== null && "text" in payload
        ? String(payload.text)
        : typeof payload === "string"
          ? payload
          : JSON.stringify(payload ?? "");
    console.log(text);
    return;
  }

  if (sub === "write") {
    const id = parsed._[1];
    const text = parsed._.slice(2).join(" ");
    if (!id || parsed._.length < 3) exitWith(1, "Usage: calixto notes write <id> <text>");

    const nodes = await client.request("node.list", { workspaceId });
    const note = Array.isArray(nodes) ? nodes.find((n) => n.kind === "note" && n.id === id) : null;
    if (!note) {
      exitWith(1, `Error: Note '${id}' not found.`);
    }

    const payload =
      typeof note.payload === "object" && note.payload !== null
        ? { ...note.payload, text }
        : { text };

    const noteId = note.id;
    await client.request("node.update", {
      workspaceId,
      nodeId: noteId,
      patch: { payload },
    });

    console.log(`Note ${noteId} updated.`);
    return;
  }

  exitWith(1, "Unknown notes command. Use: notes list, notes read <id>, or notes write <id> <text>");
}

const VALID_ROLES = [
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
];

function normalizeRole(role) {
  if (!role) return "engineer";
  const r = role.toLowerCase().trim();
  if (VALID_ROLES.includes(r)) return r;
  if (r.includes("review")) return "reviewer";
  if (r.includes("lead") || r.includes("coordenador") || r.includes("gerente")) return "leader";
  if (r.includes("qa") || r.includes("test")) return "qa";
  if (r.includes("dev") || r.includes("code") || r.includes("prog")) return "developer";
  if (r.includes("sec") || r.includes("audit")) return "security";
  if (r.includes("doc") || r.includes("write")) return "documenter";
  if (r.includes("arch")) return "architect";
  if (r.includes("research") || r.includes("pesq")) return "researcher";
  if (r.includes("ops") || r.includes("infra")) return "devops";
  return "engineer";
}

/** Escapes for `ask --raw`: \n Enter, \t Tab, \e ESC, \xNN byte, \\ backslash. */
function unescapeRaw(text) {
  return String(text).replace(/\\(x[0-9a-fA-F]{2}|[netr\\])/g, (_m, c) => {
    if (c[0] === "x") return String.fromCharCode(parseInt(c.slice(1), 16));
    return { n: "\r", t: "\t", e: "\x1b", r: "\r", "\\": "\\" }[c];
  });
}

/** Finds the agent node (and its terminal) a name/id refers to. */
async function findAgentTarget(client, workspaceId, target) {
  const [agents, nodes] = await Promise.all([
    client.request("agent.list", { workspaceId }),
    client.request("node.list", { workspaceId }),
  ]);
  const lower = String(target).toLowerCase();
  const agent =
    agents.find((a) => a.id === target || a.nodeId === target || a.name === target) ||
    agents.find((a) => a.name?.toLowerCase() === lower) ||
    agents.find((a) => a.name?.toLowerCase().includes(lower));
  const node = nodes.find((n) => n.id === (agent?.nodeId ?? target)) || null;
  return { agent, node, terminalId: node?.payload?.terminalId ?? null };
}

async function assertConnected(client, workspaceId, fromNodeId, toNodeId, label) {
  if (!fromNodeId || !toNodeId) return;
  const conns = await client.request("connection.list", { workspaceId });
  const ok = conns.some(
    (c) =>
      c.kind === "comm" &&
      ((c.from === fromNodeId && c.to === toNodeId) || (!c.directed && c.from === toNodeId && c.to === fromNodeId)),
  );
  if (!ok) {
    const e = new Error(`'${label}' não está conectado a este terminal (conexão 'comm' ausente)`);
    e.exitCode = 4;
    throw e;
  }
}

async function handleAskRaw(client, workspaceId, target, raw) {
  const { node, terminalId: targetTerminal } = await findAgentTarget(client, workspaceId, target);
  if (!node || !targetTerminal) exitWith(2, `error: agente '${target}' não encontrado ou sem terminal ativo`);
  await assertConnected(client, workspaceId, await findCallerNodeId(client, workspaceId), node.id, target);
  const before = (await client.request("terminal.screen", { workspaceId, terminalId: targetTerminal })).lines;
  await client.request("terminal.write", { workspaceId, terminalId: targetTerminal, data: unescapeRaw(raw) });
  const text = await readTerminalDelta(client, workspaceId, targetTerminal, before);
  console.log(text);
  process.exit(0);
}

async function handleAskBatch(client, workspaceId, json, timeoutSec) {
  let map;
  try {
    map = JSON.parse(json);
  } catch {
    exitWith(1, 'error: --batch espera um JSON {"Agente": "prompt", ...}');
  }
  if (!map || typeof map !== "object" || Array.isArray(map) || Object.keys(map).length === 0) {
    exitWith(1, "error: --batch espera um objeto JSON não vazio {nome: prompt}");
  }
  const fromNodeId = await findCallerNodeId(client, workspaceId);
  const waitMs = timeoutSec * 1000;
  const results = await Promise.all(
    Object.entries(map).map(async ([name, prompt]) => {
      try {
        const res = await client.request(
          "agent.ask",
          { workspaceId, target: name, prompt: String(prompt), timeoutMs: waitMs, ...(fromNodeId ? { fromNodeId } : {}) },
          waitMs + 15000,
        );
        return res.status === "failed" ? { name, error: res.reply } : { name, output: res.reply };
      } catch (error) {
        return { name, error: error.message };
      }
    }),
  );
  console.log(JSON.stringify(results, null, 2));
  process.exit(results.some((r) => r.error) ? 5 : 0);
}

async function handleDebug(client) {
  const lines = [];
  lines.push(`pipe: ${pipe}`);
  lines.push(`terminal: ${terminalId}`);
  lines.push(`token: ${token ? "presente (oculto)" : "AUSENTE"}`);
  lines.push(`runtime: ${process.execPath} ${process.version}`);
  try {
    const workspaceId = await resolveWorkspaceId(client);
    lines.push(`workspace: ${workspaceId}`);
    const nodes = await client.request("node.list", { workspaceId });
    const me = nodes.find((n) => n.payload?.terminalId === terminalId);
    lines.push(`nós no canvas: ${nodes.length}`);
    lines.push(`este terminal no canvas: ${me ? `${me.kind} ${me.id}` : "NÃO encontrado (sem nó, 'ask' não valida conexão)"}`);
    lines.push("daemon: OK (autenticado)");
  } catch (error) {
    lines.push(`daemon: FALHA — ${error.message}`);
  }
  console.log(lines.join("\n"));
}

/** Resolves a note by id, id prefix, name, title or first line. */
function findNote(nodes, key) {
  const notes = nodes.filter((n) => n.kind === "note");
  const lower = String(key).toLowerCase();
  const text = (n) => String(n.payload?.text ?? "");
  return (
    notes.find((n) => n.id === key) ||
    notes.find((n) => n.payload?.name === key || n.payload?.title === key) ||
    notes.find((n) => String(n.payload?.name ?? n.payload?.title ?? "").toLowerCase() === lower) ||
    notes.find((n) => text(n).split("\n")[0].trim().toLowerCase() === lower) ||
    notes.find((n) => n.id.toLowerCase().startsWith(lower) && lower.length >= 6) ||
    notes.find((n) => text(n).startsWith(key)) ||
    null
  );
}

const noteName = (n) => n.payload?.name || n.payload?.title || String(n.payload?.text ?? "").split("\n")[0].trim() || "Note";

function numberedLines(text, offset, limit) {
  const lines = text.split("\n");
  const start = Math.max(1, Number(offset) || 1);
  const end = limit ? Math.min(lines.length, start - 1 + Number(limit)) : lines.length;
  const width = String(end).length;
  const out = [];
  for (let i = start; i <= end; i++) out.push(`${String(i).padStart(width, " ")}\t${lines[i - 1]}`);
  return out.join("\n");
}

async function updateNoteText(client, workspaceId, note, text) {
  if (note.locked) exitWith(4, `error: a nota '${noteName(note)}' está bloqueada (locked) e é somente leitura`);
  const payload = typeof note.payload === "object" && note.payload !== null ? { ...note.payload, text } : { text };
  await client.request("node.update", { workspaceId, nodeId: note.id, patch: { payload } });
}

async function handleNoteExtended(client, workspaceId, parsed, numbered) {
  const sub = parsed._[0];

  if (sub === "create") {
    const content = decodeContent(parsed._.slice(1).join(" "));
    const name = parsed.name || (content.split("\n")[0].trim().slice(0, 60) || "Note");
    const nodes = await client.request("node.list", { workspaceId });
    const callerNode = nodes.find((n) => n.payload?.terminalId === terminalId);
    const x = callerNode ? callerNode.x - 300 : 100;
    const y = callerNode ? callerNode.y : 100;
    const payload = { text: content, ...(parsed.name ? { name: parsed.name } : {}), ...(parsed.color ? { color: parsed.color } : {}), ...(parsed.stack ? { stack: parsed.stack } : {}) };
    const node = await client.request("node.add", { workspaceId, kind: "note", x, y, w: 280, h: 220, payload });
    if (callerNode) {
      await client.request("connection.create", { workspaceId, from: callerNode.id, to: node.id, kind: "ref", directed: false }).catch(() => {});
    }
    exitWith(0, `Created note "${name}" (${node.id})`);
  }

  const key = parsed._[1];
  if (!key) exitWith(1, `Uso: calixto note ${sub} "Nome da nota" ...`);
  const nodes = await client.request("node.list", { workspaceId });
  const note = findNote(nodes, key);
  if (!note) exitWith(2, `error: nota '${key}' não encontrada. Rode: calixto list`);

  if (sub === "read") {
    const text = String(note.payload?.text ?? "");
    console.log(numbered || parsed._[2] ? numberedLines(text, parsed._[2], parsed._[3]) : text);
    return;
  }

  if (sub === "write") {
    if (parsed._.length < 3) exitWith(1, 'Uso: calixto note write "Nome" "conteúdo"');
    const before = noteName(note);
    const next = decodeContent(parsed._.slice(2).join(" "));
    await updateNoteText(client, workspaceId, note, next);
    const after = noteName({ payload: { ...(note.payload || {}), text: next } });
    exitWith(0, after !== before ? `Note updated; its name followed the first line and is now "${after}" (was "${before}").` : `Note "${before}" updated.`);
  }

  if (sub === "edit") {
    const oldText = parsed._[2] === undefined ? undefined : decodeContent(parsed._[2]);
    const newText = parsed._[3] === undefined ? undefined : decodeContent(parsed._[3]);
    if (oldText === undefined || newText === undefined) exitWith(1, 'Uso: calixto note edit "Nome" "texto antigo" "texto novo"');
    const text = String(note.payload?.text ?? "");
    const count = text.split(oldText).length - 1;
    if (count === 0) exitWith(2, "error: texto antigo não encontrado na nota (nada foi alterado)");
    if (count > 1) exitWith(1, `error: texto antigo aparece ${count} vezes; seja mais específico (nada foi alterado)`);
    await updateNoteText(client, workspaceId, note, text.replace(oldText, () => newText));
    exitWith(0, `Note "${noteName(note)}" edited.`);
  }

  if (sub === "stack" || sub === "unstack") {
    const payload = { ...(note.payload ?? {}) };
    if (sub === "stack") payload.stack = parsed._[2] || "Fichário";
    else delete payload.stack;
    await client.request("node.update", { workspaceId, nodeId: note.id, patch: { payload } });
    exitWith(0, sub === "stack" ? `Note "${noteName(note)}" filed in "${payload.stack}"` : `Note "${noteName(note)}" removed from its stack`);
  }

  if (sub === "delete") {
    if (note.locked) exitWith(4, `error: a nota '${noteName(note)}' está bloqueada (locked)`);
    await client.request("node.delete", { workspaceId, nodeId: note.id });
    exitWith(0, `Note "${noteName(note)}" deleted.`);
  }

  exitWith(1, `Subcomando desconhecido: note ${sub}. Use: create|read|write|edit|stack|unstack|delete`);
}

async function findCallerNodeId(client, workspaceId) {
  try {
    const nodes = await client.request("node.list", { workspaceId });
    const caller = nodes.find((n) => n.payload?.terminalId === terminalId);
    return caller ? caller.id : null;
  } catch {
    return null;
  }
}

/** Resolves "Claude Code" / "claude-code" / "codex" against the daemon's preset list. */
async function resolvePreset(client, wanted) {
  const presets = await client.request("preset.list", {});
  const norm = (v) => String(v).toLowerCase().replace(/[^a-z0-9]/g, "");
  const key = norm(wanted);
  return (
    presets.find((p) => norm(p.id) === key || norm(p.name) === key) ||
    presets.find((p) => norm(p.id).startsWith(key) || norm(p.name).includes(key) || norm(p.executable) === key) ||
    null
  );
}

async function resolveNodeOrAgentId(client, workspaceId, query) {
  if (!query) return query;
  try {
    const nodes = await client.request("node.list", { workspaceId });
    const lower = query.toLowerCase();
    const nodeMatch = nodes.find(
      (n) =>
        n.id === query ||
        n.id.toLowerCase().startsWith(lower) ||
        n.payload?.name?.toLowerCase() === lower ||
        n.payload?.title?.toLowerCase() === lower ||
        n.payload?.name?.toLowerCase().includes(lower) ||
        n.payload?.title?.toLowerCase().includes(lower) ||
        String(n.payload?.text || "").toLowerCase().startsWith(lower)
    );
    if (nodeMatch) return nodeMatch.id;

    const agents = await client.request("agent.list", { workspaceId });
    const agentMatch = agents.find(
      (a) =>
        a.id === query ||
        a.id.toLowerCase().startsWith(lower) ||
        a.name?.toLowerCase() === lower ||
        a.name?.toLowerCase().includes(lower)
    );
    if (agentMatch) return agentMatch.nodeId || agentMatch.id;
  } catch {}
  return query;
}

/** Names and looks of each node (never what it holds). */
const AGENT_COLORS = { blue: "#3b82f6", red: "#ef4444", green: "#22c55e", orange: "#f97316", purple: "#a855f7", pink: "#ec4899", cyan: "#06b6d4", yellow: "#eab308" };
const NOTE_COLORS = ["yellow", "pink", "blue", "green", "orange", "purple", "white", "charcoal", "slate", "midnight"];

/** `--color` for agents: a known name or #hex. Returns the stored hex, `null` for "default". */
function resolveAgentColor(value) {
  if (value === "default") return null;
  if (AGENT_COLORS[value]) return AGENT_COLORS[value];
  if (/^#[0-9a-fA-F]{6}$/.test(value)) return value;
  exitWith(1, `error: cor inválida '${value}'. Use: ${Object.keys(AGENT_COLORS).join(", ")}, default ou #RRGGBB`);
}

/** Free name among agents: "Name", then "Name #2", "Name #3".... */
function uniqueAgentName(agents, wanted, ignoreId) {
  const taken = new Set(agents.filter((a) => a.id !== ignoreId).map((a) => a.name.toLowerCase()));
  if (!taken.has(wanted.toLowerCase())) return wanted;
  for (let i = 2; ; i++) {
    const candidate = `${wanted} #${i}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

function checkDisplayName(name) {
  if (name.length > 80) exitWith(1, "error: o nome pode ter no máximo 80 caracteres");
}

async function handleRecruit(client, args) {
  const workspaceId = await resolveWorkspaceId(client);
  const parsed = parseNamedArgs(args);
  const replaceTarget = parsed.replace;
  const wantedName = parsed._[0];
  if (!wantedName && !replaceTarget) {
    // An unnamed teammate is called "Recruit"
  }
  if (wantedName) checkDisplayName(wantedName);
  if (wantedName && wantedName.includes("@")) exitWith(1, 'error: nomes de agente não podem conter "@" (reservado a outros workspaces)');

  const agents = await client.request("agent.list", { workspaceId });
  const nodes = await client.request("node.list", { workspaceId });
  // --role aceita papel embutido, responsabilidade salva do usuário ou texto livre (antes tudo virava um papel embutido por heurística)
  const spec = parsed.role ? await resolveResponsibility(client, parsed.role, typeof parsed.prompt === "string" ? parsed.prompt : undefined) : undefined;
  const role = spec?.role;
  const wantsAgent = parsed.preset !== undefined || parsed.command !== undefined;
  const preset = wantsAgent && parsed.preset ? await resolvePreset(client, parsed.preset) : null;
  if (parsed.preset && !preset) exitWith(2, `error: preset '${parsed.preset}' not found. Run: calixto preset list`);
  const color = parsed.color !== undefined ? resolveAgentColor(parsed.color) : undefined;
  if (parsed.dir && !existsSync(parsed.dir)) exitWith(1, `error: --dir '${parsed.dir}' não existe`);

  // ---- recruit --replace "Old": troca o agente do nó no lugar (conexões, posição e notas continuam)
  if (replaceTarget) {
    if (parsed.floor || parsed.workspace) exitWith(1, "error: --replace não pode ser combinado com --floor nem --workspace");
    const { agent: old, node: oldNode } = await findAgentTarget(client, workspaceId, replaceTarget);
    if (!old || !oldNode) exitWith(2, `error: teammate '${replaceTarget}' não encontrado`);
    const oldPayload = oldNode.payload || {};
    const command = parsed.command || (preset ? [preset.executable, ...preset.args].join(" ") : oldPayload.command);
    if (!command) exitWith(1, "error: --replace precisa de --preset ou --command");

    const newTerm = await client.request("terminal.create", {
      workspaceId,
      shell: "powershell",
      command,
      ...(parsed.dir || oldPayload.cwd ? { cwd: parsed.dir || oldPayload.cwd } : {}),
    });
    if (oldPayload.terminalId) {
      await client.request("terminal.kill", { workspaceId, terminalId: oldPayload.terminalId }).catch(() => {});
    }
    const newName = wantedName ? uniqueAgentName(agents, wantedName, old.id) : old.name;
    const payload = {
      ...oldPayload,
      name: newName,
      command,
      terminalId: newTerm.id,
      ...(preset ? { model: preset.id } : {}),
      ...(spec ? { role, prompt: spec.prompt, ...(spec.builtin ? {} : { roleName: spec.name }) } : {}),
      ...(parsed.icon ? { icon: parsed.icon === "default" ? undefined : parsed.icon } : {}),
      ...(color !== undefined ? { color: color ?? undefined } : {}),
      ...(parsed.dir ? { cwd: parsed.dir } : {}),
    };
    await client.request("node.update", { workspaceId, nodeId: oldNode.id, patch: { payload } });
    await client.request("agent.update", {
      workspaceId,
      agentId: old.id,
      name: newName,
      ...(preset ? { model: preset.id } : {}),
      ...(spec ? { role, systemPrompt: spec.prompt } : {}),
    });
    if (spec && !parsed["no-notify"]) {
      await waitTerminalQuiet(client, workspaceId, newTerm.id);
      await typeIntoTerminal(client, workspaceId, newTerm.id, responsibilityMessage(spec.name, spec.prompt));
    }
    exitWith(0, `Replaced '${old.name}' with '${newName}' (${preset ? preset.id : "custom command"}); connections kept, process restarted (terminal ${newTerm.id.slice(0, 8)})`);
  }

  // ---- recruit novo
  // Sem --preset/--command o recruit é uma cópia de quem chama (mesmo comando).
  const callerNode = nodes.find((n) => n.id === terminalId || n.payload?.terminalId === terminalId) || null;
  let command;
  let model;
  if (parsed.command) {
    command = parsed.command;
    model = preset ? preset.id : "custom";
  } else if (preset) {
    command = [preset.executable, ...preset.args].join(" ");
    model = preset.id;
  } else if (callerNode?.payload?.command) {
    command = callerNode.payload.command;
    model = callerNode.payload.model || "custom";
  } else {
    const fallback = await resolvePreset(client, "claude-code");
    command = fallback ? [fallback.executable, ...fallback.args].join(" ") : "claude";
    model = fallback ? fallback.id : "custom";
  }

  const name = uniqueAgentName(agents, wantedName || "Recruit");
  const roleToUse = role ?? "engineer";

  let x = 100;
  let y = 100;
  if (callerNode) {
    // ao lado do chamador (a largura REAL dele conta: o terminal padrão tem 640), sem encostar em nenhum nó
    const W = 360;
    const H = 240;
    const GAP = 48;
    const free = (px, py) => !nodes.some((n) => px < n.x + (n.w ?? 320) + GAP && px + W + GAP > n.x && py < n.y + (n.h ?? 220) + GAP && py + H + GAP > n.y);
    const startX = callerNode.x + (callerNode.w ?? 640) + GAP;
    x = startX;
    y = callerNode.y;
    for (let col = 0; col < 6 && !free(x, y); col++) {
      for (let row = 0; row < 8 && !free(x, y); row++) y += H + GAP;
      if (!free(x, y)) {
        x += W + GAP;
        y = callerNode.y;
      }
    }
  } else if (nodes.length > 0) {
    y = Math.max(...nodes.map((n) => n.y + (n.h ?? 220))) + 48;
  }

  // O terminal nasce no daemon (com o comando) ANTES do nó, para que o nó já aponte para um PTY vivo.
  const term = await client.request("terminal.create", {
    workspaceId,
    shell: "powershell",
    command,
    ...(parsed.dir ? { cwd: parsed.dir } : {}),
  });

  let node;
  try {
    node = await client.request("node.add", {
      workspaceId,
      kind: "agent",
      x,
      y,
      w: 360,
      h: 240,
      payload: {
        name,
        role: roleToUse,
        ...(spec ? { prompt: spec.prompt, ...(spec.builtin ? {} : { roleName: spec.name }) } : {}),
        model,
        command,
        terminalId: term.id,
        ...(parsed.dir ? { cwd: parsed.dir } : {}),
        ...(parsed.icon && parsed.icon !== "default" ? { icon: parsed.icon } : {}),
        ...(color ? { color } : {}),
      },
    });
    await client.request("agent.create", { workspaceId, nodeId: node.id, name, role: roleToUse, model, provider: "local", ...(spec ? { systemPrompt: spec.prompt } : {}) });
  } catch (error) {
    await client.request("terminal.kill", { workspaceId, terminalId: term.id }).catch(() => {});
    if (node) await client.request("node.delete", { workspaceId, nodeId: node.id }).catch(() => {});
    throw error;
  }

  if (callerNode) {
    await client
      .request("connection.create", { workspaceId, from: callerNode.id, to: node.id, kind: "comm", directed: false })
      .catch(() => {});
  }

  // o agente recém-criado ainda está subindo: entrega a responsabilidade quando a tela inicial terminar de desenhar
  let delivered = "";
  if (spec && !parsed["no-notify"]) {
    const ready = await waitTerminalQuiet(client, workspaceId, term.id);
    await typeIntoTerminal(client, workspaceId, term.id, responsibilityMessage(spec.name, spec.prompt));
    delivered = ready ? `; responsabilidade "${spec.name}" entregue` : `; responsabilidade "${spec.name}" enviada (o agente ainda estava iniciando: confira com ask)`;
  }
  exitWith(0, `Recruited '${name}' with preset '${model}' and role '${spec ? spec.name : roleToUse}' (terminal ${term.id.slice(0, 8)}, pid ${term.pid})${delivered}`);
}

/** `list`: who I am and what is wired to me (agents, notes, portals), by the names to use in other commands. */
async function handleList(client, args) {
  const workspaceId = await resolveWorkspaceId(client);
  const parsed = parseNamedArgs(args);
  const nodes = await client.request("node.list", { workspaceId });
  const agents = await client.request("agent.list", { workspaceId });
  const connections = await client.request("connection.list", { workspaceId });

  if (parsed.all) {
    console.log(`=== Calixto Workspace [${workspaceId}] ===`);
    console.log(`\nComponentes/Nós (${nodes.length}):`);
    for (const n of nodes) {
      const p = n.payload || {};
      const label = p.name || p.title || p.text?.slice(0, 30) || n.kind;
      console.log(`  [${n.kind.toUpperCase()}] ${n.id} — "${label}" (x: ${n.x}, y: ${n.y})`);
    }
    if (agents.length > 0) {
      console.log(`\nAgentes Ativos (${agents.length}):`);
      const terminals = await client.request("terminal.list", { workspaceId });
      for (const a of agents) {
        const node = nodes.find((n) => n.id === a.nodeId);
        console.log(`  ${a.id} — ${a.name} [${roleLabel(node, a).toUpperCase()}] (modelo: ${a.model}, estado: ${liveStatus(node, terminals).label})`);
      }
    }
    if (connections.length > 0) {
      console.log(`\nConexões/Fios (${connections.length}):`);
      for (const c of connections) console.log(`  - ${c.from} -> ${c.to} [tipo: ${c.kind}]`);
    }
    return;
  }

  const me = nodes.find((n) => n.payload?.terminalId === terminalId) || null;
  const myAgent = me ? agents.find((a) => a.nodeId === me.id) : null;
  const terminals = await client.request("terminal.list", { workspaceId });
  console.log("You:");
  console.log(`  - name: "${myAgent?.name || me?.payload?.name || "Terminal"}"`);
  if (roleLabel(me, myAgent)) console.log(`    role: ${roleLabel(me, myAgent)}`);

  const linked = new Set();
  for (const c of connections) {
    if (!me) break;
    if (c.from === me.id) linked.add(c.to);
    else if (c.to === me.id && !c.directed) linked.add(c.from);
    else if (c.to === me.id) linked.add(c.from); // fio dirigido: quem está ligado a mim também é alcançável para leitura
  }
  const linkedNodes = nodes.filter((n) => linked.has(n.id));
  const peers = linkedNodes.filter((n) => n.kind === "agent" || n.kind === "terminal");
  const notes = linkedNodes.filter((n) => n.kind === "note");
  const portals = linkedNodes.filter((n) => n.kind === "file" && n.payload?.type === "portal");

  if (peers.length + notes.length + portals.length === 0) {
    console.log("\nNo connected agents, notes, or portals. Use the Connect button in the terminal toolbar (or `calixto connect`) to connect to another terminal, note, or portal.");
    return;
  }
  if (peers.length > 0) {
    console.log("\nAgents:");
    for (const n of peers) {
      const a = agents.find((x) => x.nodeId === n.id);
      console.log(`  - name: "${a?.name || n.payload?.name || n.id}"`);
      if (roleLabel(n, a)) console.log(`    role: ${roleLabel(n, a)}`);
      if (a?.model) console.log(`    preset: ${a.model}`);
      console.log(`    status: ${liveStatus(n, terminals).label}`);
    }
  }
  if (notes.length > 0) {
    console.log("\nNotes:");
    for (const n of notes) {
      console.log(`  - name: "${noteName(n)}"${n.locked ? "  (locked: true)" : ""}${n.payload?.stack ? `  (fichário: ${n.payload.stack})` : ""}`);
    }
  }
  if (portals.length > 0) {
    console.log("\nPortals:");
    for (const n of portals) console.log(`  - name: "${n.payload?.title || n.payload?.name || "Portal"}"  url: ${n.payload?.url || "about:blank"}`);
  }
}

/** `arrange`: what things are called and how they look; never what they hold. */
async function handleArrange(client, args) {
  const workspaceId = await resolveWorkspaceId(client);
  const parsed = parseNamedArgs(args);
  const nodes = await client.request("node.list", { workspaceId });
  const agents = await client.request("agent.list", { workspaceId });
  const me = nodes.find((n) => n.payload?.terminalId === terminalId) || null;

  if (parsed._.length === 0) {
    console.log("Looks you may arrange:");
    for (const n of nodes.filter((x) => x.kind === "agent" || x.kind === "terminal")) {
      const a = agents.find((x) => x.nodeId === n.id);
      console.log(`  agent "${a?.name || n.payload?.name || n.id}": icon=${n.payload?.icon || "default"} color=${n.payload?.color || "default"}${n.id === me?.id ? "  (you)" : ""}`);
    }
    for (const n of nodes.filter((x) => x.kind === "note")) {
      console.log(`  note "${noteName(n)}": color=${n.payload?.color || "default"}${n.locked ? " (locked)" : ""}`);
    }
    console.log(`\nAgent colors: ${Object.keys(AGENT_COLORS).join(", ")}\nNote colors: ${NOTE_COLORS.join(", ")}\n--icon takes a name, one emoji, or "default"; --color also takes #RRGGBB.`);
    return;
  }

  const key = parsed._[0];
  const forceNote = parsed.note !== undefined;
  const forceAgent = parsed.agent !== undefined;
  const agentHit = forceNote ? null : await findAgentTarget(client, workspaceId, key);
  const noteHit = forceAgent ? null : findNote(nodes, key);
  const agentFound = agentHit && agentHit.node;
  if (agentFound && noteHit) exitWith(1, `error: '${key}' é ao mesmo tempo um agente e uma nota; use --agent ou --note`);
  if (!agentFound && !noteHit) exitWith(2, `error: '${key}' não encontrado. Rode: calixto list`);
  if (parsed.name !== undefined) checkDisplayName(String(parsed.name));

  if (agentFound) {
    const { agent, node } = agentHit;
    const payload = { ...(node.payload || {}) };
    let finalName = agent?.name || payload.name;
    if (parsed.name !== undefined) {
      if (String(parsed.name).includes("@")) exitWith(1, 'error: nomes de agente não podem conter "@"');
      finalName = uniqueAgentName(agents, String(parsed.name), agent?.id);
      payload.name = finalName;
    }
    if (parsed.icon !== undefined) {
      if (parsed.icon === "default") delete payload.icon;
      else payload.icon = parsed.icon;
    }
    if (parsed.color !== undefined) {
      const hex = resolveAgentColor(parsed.color);
      if (hex === null) delete payload.color;
      else payload.color = hex;
    }
    await client.request("node.update", { workspaceId, nodeId: node.id, patch: { payload } });
    if (agent && finalName !== agent.name) await client.request("agent.update", { workspaceId, agentId: agent.id, name: finalName });
    exitWith(0, `Arranged agent "${finalName}"${finalName !== parsed.name && parsed.name ? ` (nome '${parsed.name}' já existia)` : ""}`);
  }

  const note = noteHit;
  if (note.locked) exitWith(4, `error: a nota '${noteName(note)}' está bloqueada (locked)`);
  const payload = { ...(note.payload || {}) };
  if (parsed.name !== undefined) {
    const clash = nodes.some((n) => n.kind === "note" && n.id !== note.id && noteName(n).toLowerCase() === String(parsed.name).toLowerCase());
    if (clash) exitWith(1, `error: já existe uma nota chamada '${parsed.name}'`);
    payload.name = String(parsed.name);
  }
  if (parsed.icon !== undefined) exitWith(1, "error: notas não têm ícone");
  if (parsed.color !== undefined) {
    if (parsed.color === "default") delete payload.color;
    else if (NOTE_COLORS.includes(parsed.color)) payload.color = parsed.color;
    else exitWith(1, `error: cor de nota inválida '${parsed.color}'. Use: ${NOTE_COLORS.join(", ")}`);
  }
  await client.request("node.update", { workspaceId, nodeId: note.id, patch: { payload } });
  exitWith(0, `Arranged note "${noteName({ payload })}"`);
}

/**
 * Note content arguments: `\n` is a newline, `\t` a tab, `\\` one literal backslash; anything else passes through
 * "\\n" therefore stores the two characters `\n`.
 */
function decodeContent(text) {
  return String(text).replace(/\\([nt\\])/g, (_m, c) => (c === "n" ? "\n" : c === "t" ? "\t" : "\\"));
}

const stripAnsi = (text) => text.replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "");

/** After `ask --raw`: the terminal text the input produced (first output, then a quiet moment). */
/** Lines of `after` that were not already on screen in `before` (as a multiset), in order. */
function newScreenLines(before, after) {
  const seen = new Map();
  for (const l of before) if (l.trim()) seen.set(l, (seen.get(l) ?? 0) + 1);
  const out = [];
  for (const l of after) {
    if (!l.trim()) continue;
    const left = seen.get(l) ?? 0;
    if (left > 0) seen.set(l, left - 1);
    else out.push(l);
  }
  return out;
}

/** After `ask --raw`: what the input made the terminal show (rendered screen, first change then a quiet moment). */
async function readTerminalDelta(client, workspaceId, terminalIdToRead, before, maxMs = 8000, quietMs = 1200) {
  const read = async () => (await client.request("terminal.screen", { workspaceId, terminalId: terminalIdToRead })).lines;
  const started = Date.now();
  let last = before;
  let lastChange = Date.now();
  let saw = false;
  while (Date.now() - started < maxMs) {
    await new Promise((resolve) => setTimeout(resolve, 200));
    const now = await read();
    if (now.join("\n") !== last.join("\n")) {
      last = now;
      lastChange = Date.now();
      saw = true;
    } else if (saw && Date.now() - lastChange >= quietMs) break;
  }
  return newScreenLines(before, last).join("\n").trim();
}

async function handleNotify(client, args) {
  const workspaceId = await resolveWorkspaceId(client);
  const parsed = parseNamedArgs(args);
  const message = parsed._.join(" ");
  if (!message) exitWith(1, 'Uso: calixto notify "mensagem"');
  const nodes = await client.request("node.list", { workspaceId });
  const me = nodes.find((n) => n.payload?.terminalId === terminalId);
  await client.request("notify.send", { workspaceId, message, ...(me?.payload?.name ? { from: String(me.payload.name) } : {}) });
  exitWith(0, "Notification sent.");
}

async function handleDismiss(client, args) {
  const workspaceId = await resolveWorkspaceId(client);
  const parsed = parseNamedArgs(args);
  const target = parsed._[0];
  if (!target) {
    exitWith(1, 'error: usage: calixto dismiss "Name"');
  }

  const agents = await client.request("agent.list", { workspaceId });
  const nodes = await client.request("node.list", { workspaceId });

  const lower = target.toLowerCase();
  const matchAgent = agents.find(
    (a) =>
      a.name?.toLowerCase().includes(lower) ||
      a.id.toLowerCase().startsWith(lower) ||
      a.role?.toLowerCase().includes(lower)
  );

  const matchNode = nodes.find(
    (n) =>
      n.id === matchAgent?.nodeId ||
      n.id.toLowerCase().startsWith(lower) ||
      n.payload?.name?.toLowerCase().includes(lower)
  );

  if (!matchAgent && !matchNode) {
    exitWith(2, `error: agent '${target}' not found among connected agents`);
  }

  // Deletar conexões associadas ao nó ou agente
  try {
    const connections = await client.request("connection.list", { workspaceId });
    const targetIds = new Set([matchNode?.id, matchAgent?.id, matchAgent?.nodeId].filter(Boolean));
    for (const c of connections) {
      if (targetIds.has(c.from) || targetIds.has(c.to)) {
        await client.request("connection.delete", { workspaceId, connectionId: c.id });
      }
    }
  } catch {}

  // Encerrar o terminal (PTY) do agente, senão o processo fica órfão no daemon
  const dismissedTerminalId = matchNode?.payload?.terminalId;
  if (dismissedTerminalId) {
    try {
      await client.request("terminal.kill", { workspaceId, terminalId: dismissedTerminalId });
    } catch {}
  }

  // Deletar agente
  if (matchAgent) {
    try {
      await client.request("agent.delete", { workspaceId, agentId: matchAgent.id });
    } catch {}
  }

  // Deletar nó
  if (matchNode) {
    try {
      await client.request("node.delete", { workspaceId, nodeId: matchNode.id });
    } catch {}
  }

  exitWith(0, `Dismissed '${target}'`);
}

async function handleConnect(client, args) {
  const workspaceId = await resolveWorkspaceId(client);
  const parsed = parseNamedArgs(args);
  const fromRaw = parsed._[0];
  const toRaw = parsed._[1];

  if (!fromRaw || !toRaw) {
    exitWith(1, 'error: usage: calixto connect "From" "To" [--kind <comm|dep|ref>] [--directed]');
  }

  const from = await resolveNodeOrAgentId(client, workspaceId, fromRaw);
  const to = await resolveNodeOrAgentId(client, workspaceId, toRaw);
  const kind = parsed.kind || "comm";
  const directed = parsed.directed !== "false";

  try {
    const conn = await client.request("connection.create", {
      workspaceId,
      from,
      to,
      kind,
      directed,
    });
    exitWith(0, `Conexão '${conn.kind}' criada entre ${conn.from} -> ${conn.to} (Connected '${fromRaw}' ↔ '${toRaw}', ID: ${conn.id})`);
  } catch (err) {
    exitWith(1, `error: failed to connect: ${err.message}`);
  }
}

/**
 * Responsabilidade pedida por um agente: papel embutido (pelo id), responsabilidade salva do usuário (pelo nome) ou texto livre.
 * Texto livre não precisa existir antes: é isso que deixa uma IA dar uma função NOVA a um terminal.
 */
async function resolveResponsibility(client, text, promptOverride) {
  const wanted = String(text).trim();
  if (!wanted) exitWith(1, "error: informe a responsabilidade (ex.: \"Revisão de segurança\")");
  if (wanted.length > 100) exitWith(1, "error: o nome da responsabilidade tem no máximo 100 caracteres (use --prompt para as instruções)");
  const lower = wanted.toLowerCase();
  const custom = (await client.request("role.list", {})).find((r) => r.custom && r.name.toLowerCase() === lower);
  if (custom) return { name: custom.name, role: "assistant", prompt: promptOverride ?? custom.systemPrompt, saved: true };
  if (VALID_ROLES.includes(lower)) {
    const def = await client.request("role.get", { role: lower });
    return { name: def.name, role: lower, prompt: promptOverride ?? def.systemPrompt, saved: false, builtin: true };
  }
  return {
    name: wanted,
    role: "assistant",
    prompt: promptOverride ?? `Atue como "${wanted}". Cumpra com excelência as atribuições dessa responsabilidade e avise quando terminar.`,
    saved: false,
  };
}

/** Texto entregue ao agente que já está rodando (o que foi gravado só valeria no próximo início). Igual ao da interface. */
const responsibilityMessage = (name, prompt) => `A partir de agora sua responsabilidade é "${name}".${prompt ? ` Instruções: ${prompt.replace(/\s+/g, " ").trim()}` : ""}`;

/** Digita a mensagem no terminal e confirma com Enter depois de um instante (TUIs como Claude/agy tratam texto + Enter juntos como colagem). */
async function typeIntoTerminal(client, workspaceId, targetTerminal, message) {
  // Pelo daemon: com o Language Engine ligado, o texto vai no idioma de trabalho do agente; desligado, é digitado como sempre.
  // Daemon sem esse método (versão antiga): cai no caminho de antes.
  try {
    await client.request("terminal.instruct", { workspaceId, terminalId: targetTerminal, text: message });
    return;
  } catch (err) {
    if (err?.code !== "METHOD_NOT_FOUND" && err?.code !== "INVALID_PARAMS") throw err;
  }
  await client.request("terminal.write", { workspaceId, terminalId: targetTerminal, data: message });
  await new Promise((resolve) => setTimeout(resolve, 600));
  await client.request("terminal.write", { workspaceId, terminalId: targetTerminal, data: "\r" });
}

/** Espera o programa do terminal terminar de desenhar a tela inicial (sem mudança por `quietMs`), no máximo `maxMs`. */
async function waitTerminalQuiet(client, workspaceId, targetTerminal, quietMs = 1800, maxMs = 25_000) {
  const start = Date.now();
  let last = "";
  let changedAt = Date.now();
  while (Date.now() - start < maxMs) {
    const screen = (await client.request("terminal.screen", { workspaceId, terminalId: targetTerminal })).lines.join("\n").trim();
    if (screen !== last) {
      last = screen;
      changedAt = Date.now();
    } else if (last.length > 0 && Date.now() - changedAt >= quietMs) return true;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  return false;
}

/** Terminal ou agente do canvas pelo nome/id. Terminal comum também vale: ganha um agente ao receber a responsabilidade. */
async function findTerminalOrAgentNode(client, workspaceId, target) {
  const [agents, nodes] = await Promise.all([client.request("agent.list", { workspaceId }), client.request("node.list", { workspaceId })]);
  const lower = String(target).toLowerCase();
  const runnable = nodes.filter((n) => n.kind === "agent" || n.kind === "terminal");
  const byAgent = agents.find((a) => a.id === target || a.nodeId === target || a.name?.toLowerCase() === lower);
  const node =
    runnable.find((n) => n.id === target || n.id === byAgent?.nodeId) ||
    runnable.find((n) => n.id.toLowerCase().startsWith(lower)) ||
    runnable.find((n) => String(n.payload?.name ?? "").toLowerCase() === lower) ||
    runnable.find((n) => String(n.payload?.name ?? "").toLowerCase().includes(lower));
  const agent = agents.find((a) => a.nodeId === node?.id) || null;
  return { node, agent, nodes, agents };
}

async function handleRole(client, args) {
  const workspaceId = await resolveWorkspaceId(client);
  const parsed = parseNamedArgs(args);
  const sub = parsed._[0] || "list";

  if (sub === "list" || sub === "ls") {
    console.log("Responsabilidades do usuário (use o nome em `role assign`):");
    const custom = (await client.request("role.list", {})).filter((r) => r.custom);
    if (custom.length === 0) console.log("  (nenhuma salva ainda: crie com `role create \"Nome\" --prompt \"instruções\"`)");
    for (const r of custom) console.log(`  - ${r.name}${r.description ? ` — ${r.description}` : ""}`);
    console.log("\nPapéis embutidos:");
    for (const r of VALID_ROLES) console.log(`  - ${r}`);
    console.log('\nQualquer outro texto também vale: `role assign "Agente" "Revisão de segurança" --prompt "Procure vulnerabilidades"`.');
    return;
  }

  if (sub === "create" || sub === "save") {
    const name = parsed._[1];
    if (!name) exitWith(1, 'error: usage: calixto role create "Nome" --prompt "instruções"');
    const created = await client.request("role.create", { name, ...(typeof parsed.prompt === "string" ? { systemPrompt: parsed.prompt } : {}) });
    exitWith(0, `Responsabilidade '${created.name}' salva. Atribua com: calixto role assign "<agente>" "${created.name}"`);
  }

  if (sub === "assign") {
    const targetName = parsed._[1];
    const roleName = parsed._[2];
    if (!targetName || !roleName) {
      exitWith(1, 'error: usage: calixto role assign "Terminal" "Responsabilidade" [--prompt "instruções"] [--save]');
    }

    const { node, agent, nodes } = await findTerminalOrAgentNode(client, workspaceId, targetName);
    if (!node) exitWith(2, `error: terminal ou agente '${targetName}' não encontrado. Veja os nomes com: calixto list`);
    const callerNode = nodes.find((n) => n.id === terminalId || n.payload?.terminalId === terminalId) || null;
    const isSelf = Boolean(callerNode && callerNode.id === node.id);
    // mesma regra do `ask`: só dá função a quem está ligado a este terminal por um fio (o próprio terminal também vale)
    if (!isSelf) await assertConnected(client, workspaceId, callerNode?.id, node.id, targetName);

    const spec = await resolveResponsibility(client, roleName, typeof parsed.prompt === "string" ? parsed.prompt : undefined);
    if (parsed.save && !spec.saved) {
      await client.request("role.create", { name: spec.name, systemPrompt: spec.prompt });
      spec.saved = true;
    }

    const name = node.payload?.name || agent?.name || "Terminal";
    let current = agent;
    const payload = { ...(node.payload || {}), roleName: spec.name, role: spec.role, prompt: spec.prompt };
    if (spec.builtin) delete payload.roleName; // papel embutido aparece pelo id (reviewer, qa...)
    if (!current) {
      // terminal comum: a responsabilidade o transforma em agente (igual ao menu "Responsabilidade…" da interface)
      payload.model = node.payload?.model || "custom";
      current = await client.request("agent.create", { workspaceId, nodeId: node.id, name, role: spec.role, systemPrompt: spec.prompt, model: payload.model });
    }
    await client.request("node.update", { workspaceId, nodeId: node.id, patch: { payload } });
    await client.request("agent.update", { workspaceId, agentId: current.id, role: spec.role, systemPrompt: spec.prompt });

    const targetTerminal = node.payload?.terminalId;
    let notified = "";
    if (parsed["no-notify"]) notified = " (o agente não foi avisado: --no-notify)";
    else if (isSelf) notified = " (é este terminal: já vale para você)";
    else if (targetTerminal) {
      await typeIntoTerminal(client, workspaceId, targetTerminal, responsibilityMessage(spec.name, spec.prompt));
      notified = " e o agente foi avisado no terminal dele";
    } else notified = " (sem terminal ativo para avisar)";
    exitWith(0, `Responsabilidade '${spec.name}' atribuída a '${name}'${agent ? "" : " (o terminal virou agente)"}${notified}`);
  }

  if (sub === "show") {
    const roleName = parsed._[1];
    if (!roleName) exitWith(1, 'error: usage: calixto role show "Responsabilidade"');
    const spec = await resolveResponsibility(client, roleName, undefined);
    console.log(`Nome: ${spec.name}${spec.saved ? " (salva pelo usuário)" : ""}\nInstruções: ${spec.prompt}`);
    return;
  }

  exitWith(1, `error: unknown role subcommand '${sub}'. Valid: list | create | assign <terminal> <responsabilidade> | show <responsabilidade>`);
}

async function handlePreset(client, args) {
  const parsed = parseNamedArgs(args);
  const sub = parsed._[0] || "list";

  if (sub === "list" || sub === "ls") {
    const presets = await client.request("preset.list", {});
    console.log("Presets de Agentes no Calixto AI:");
    for (const p of presets) console.log(`  - ${p.id}: ${p.name} (${[p.executable, ...p.args].join(" ")})`);
    return;
  }

  exitWith(1, `error: unknown preset subcommand '${sub}'. Valid: list`);
}

/** Nó de portal: o app só reconhece `kind: "file"` com `payload.type: "portal"` (não existe kind "portal"). */
const isPortalNode = (n) => n.kind === "file" && n.payload?.type === "portal";
const describePortal = (n) => `[${n.id.slice(0, 8)}] ${n.payload?.title || "Portal"} — ${n.payload?.url || "about:blank"}`;

/** Acha o portal pelo id (ou começo do id) ou pelo título. Sem referência e com um único portal, usa esse. */
async function portalTarget(client, workspaceId, ref) {
  const nodes = await client.request("node.list", { workspaceId });
  const portals = nodes.filter(isPortalNode);
  if (portals.length === 0) exitWith(2, "error: não há portal neste projeto. Crie um com: calixto portal create <url>");
  if (!ref) {
    if (portals.length === 1) return portals[0].id;
    exitWith(1, `error: informe qual portal usar:\n${portals.map((p) => `  ${describePortal(p)}`).join("\n")}`);
  }
  const lower = String(ref).toLowerCase();
  const title = (p) => String(p.payload?.title || "").toLowerCase();
  const hit =
    portals.find((p) => p.id === ref) ||
    portals.find((p) => p.id.toLowerCase().startsWith(lower)) ||
    portals.find((p) => title(p) === lower) ||
    portals.find((p) => title(p).includes(lower));
  if (!hit) exitWith(2, `error: portal '${ref}' não encontrado. Portais deste projeto:\n${portals.map((p) => `  ${describePortal(p)}`).join("\n")}`);
  return hit.id;
}

/** Primeira vaga livre ao lado de `anchor` (largura real dele + folga), sem encostar em nenhum nó. */
function freeSpotBeside(nodes, anchor, W, H) {
  const GAP = 48;
  if (!anchor) return { x: 100, y: nodes.length > 0 ? Math.max(...nodes.map((n) => n.y + (n.h ?? 220))) + GAP : 100 };
  const free = (px, py) => !nodes.some((n) => px < n.x + (n.w ?? 320) + GAP && px + W + GAP > n.x && py < n.y + (n.h ?? 220) + GAP && py + H + GAP > n.y);
  let x = anchor.x + (anchor.w ?? 640) + GAP;
  let y = anchor.y;
  for (let col = 0; col < 6 && !free(x, y); col++) {
    for (let row = 0; row < 8 && !free(x, y); row++) y += H + GAP;
    if (!free(x, y)) {
      x += W + GAP;
      y = anchor.y;
    }
  }
  return { x, y };
}

async function handlePortal(client, args) {
  const workspaceId = await resolveWorkspaceId(client);
  const parsed = parseNamedArgs(args);
  const sub = parsed._[0];

  if (!sub || sub === "list" || sub === "ls") {
    const nodes = await client.request("node.list", { workspaceId });
    const portals = Array.isArray(nodes) ? nodes.filter(isPortalNode) : [];
    if (portals.length === 0) {
      exitWith(0, "Nenhum nó de portal no workspace.");
    }
    console.log(`Portais no workspace (${portals.length}):`);
    for (const p of portals) console.log(`  - ${describePortal(p)} (pos: ${p.x}, ${p.y})`);
    return;
  }

  if (sub === "create") {
    const url = parsed._[1];
    if (!url) exitWith(1, "error: usage: calixto portal create <url> [--title <title>]");
    const title = typeof parsed.title === "string" ? parsed.title : `Portal: ${url}`;
    const nodes = await client.request("node.list", { workspaceId });
    const caller = nodes.find((n) => n.id === terminalId || n.payload?.terminalId === terminalId) || null;
    const W = 760;
    const H = 560;
    const spot = freeSpotBeside(nodes, caller, W, H);
    // o app só reconhece portal como nó "file" com payload.type "portal" (antes o CLI mandava kind "portal" e o daemon recusava)
    const node = await client.request("node.add", { workspaceId, kind: "file", x: spot.x, y: spot.y, w: W, h: H, payload: { type: "portal", url, title } });
    if (caller) await client.request("connection.create", { workspaceId, from: caller.id, to: node.id, kind: "comm", directed: false }).catch(() => {});
    // abre a página já aqui: o agente recebe título e status reais em vez de descobrir depois que não carregou
    try {
      const nav = await client.request("portal.navigate", { workspaceId, nodeId: node.id, url });
      exitWith(0, `Portal criado: [${node.id}] ${nav.url} — "${nav.title}" (HTTP ${nav.status})`);
    } catch (error) {
      exitWith(1, `Portal criado [${node.id}], mas a página não abriu: ${error.message || error}`);
    }
  }

  const ref = parsed._[1];
  const id = await portalTarget(client, workspaceId, ref);

  if (sub === "navigate" || sub === "open" || sub === "goto") {
    const url = parsed._[2];
    if (!url) exitWith(1, "error: usage: calixto portal navigate <portal> <url>");
    const res = await client.request("portal.navigate", { workspaceId, nodeId: id, url });
    exitWith(0, `Portal '${res.nodeId}' navegou com sucesso para: ${res.url} (Título: ${res.title}, HTTP ${res.status})`);
  }

  if (sub === "snapshot" || sub === "tree") {
    const res = await client.request("portal.getAccessibilityTree", { workspaceId, nodeId: id });
    console.log(`Árvore de Acessibilidade [${res.url}]:`);
    console.log(JSON.stringify(res.tree, null, 2));
    return;
  }

  const read = async (what, extra = {}) => (await client.request("portal.read", { workspaceId, nodeId: id, what, ...extra })).data;

  if (sub === "text" || sub === "read") {
    const data = await read("text", typeof parsed.selector === "string" ? { selector: parsed.selector } : {});
    console.log(`# ${data.title || "(sem título)"} — ${data.url}\n`);
    console.log(data.text || "(a página não tem texto visível)");
    if (data.truncated) console.log("\n[texto cortado em 30 mil caracteres: use --selector para ler só uma parte]");
    return;
  }

  if (sub === "elements" || sub === "inspect") {
    const data = await read("elements");
    const list = Array.isArray(data.elements) ? data.elements : [];
    console.log(`${list.length} elemento(s) interativo(s) em ${data.url}:`);
    for (const e of list) {
      const kind = e.type ? `${e.tag}[${e.type}]` : e.tag;
      const label = e.text || e.placeholder || e.name || "";
      console.log(`  ${e.selector}  ${kind}${label ? ` "${label}"` : ""}${e.href ? ` → ${e.href}` : ""}${e.disabled ? " (desativado)" : ""}`);
    }
    return;
  }

  if (sub === "links") {
    const data = await read("links");
    const list = Array.isArray(data.links) ? data.links : [];
    console.log(`${list.length} link(s) em ${data.url}:`);
    for (const l of list) console.log(`  ${l.text || "(sem texto)"} → ${l.href}`);
    return;
  }

  if (sub === "screenshot" || sub === "shot") {
    const data = await read("screenshot", parsed.full ? { fullPage: true } : {});
    exitWith(0, `Screenshot salvo em: ${data.path} (${data.width}x${data.height}) — abra o arquivo para ver a página`);
  }

  if (sub === "console" || sub === "logs") {
    const data = await read("console", parsed.clear ? { clear: true } : {});
    if (!data.logs.length) exitWith(0, "Nenhuma mensagem de console, exceção ou falha de rede registrada desde que a página abriu.");
    console.log(`${data.logs.length} registro(s) de ${data.url}:`);
    for (const line of data.logs) console.log(`  ${line}`);
    return;
  }

  const act = async (params) => client.request("portal.action", { workspaceId, nodeId: id, ...params });

  if (sub === "click") {
    if (typeof parsed.text === "string") {
      const res = await act({ action: "click", text: parsed.text });
      exitWith(0, res.message);
    }
    const selector = parsed._[2];
    if (!selector) exitWith(1, 'error: usage: calixto portal click <portal> <selector>  |  calixto portal click <portal> --text "Entrar"');
    const res = await act({ action: "click", selector });
    exitWith(0, res.message || `Elemento '${selector}' clicado com sucesso.`);
  }

  if (sub === "fill") {
    const selector = parsed._[2];
    const val = parsed._.slice(3).join(" ") || (typeof parsed.value === "string" ? parsed.value : "");
    if (!selector || !val) exitWith(1, "error: usage: calixto portal fill <portal> <selector> <value>");
    const res = await act({ action: "fill", selector, value: val });
    exitWith(0, res.message || `Elemento '${selector}' preenchido.`);
  }

  if (sub === "press") {
    const key = parsed._[2];
    if (!key) exitWith(1, "error: usage: calixto portal press <portal> <Enter|Tab|Escape|ArrowDown|...|caractere>");
    exitWith(0, (await act({ action: "press", key })).message);
  }

  if (sub === "scroll") {
    const res = await act({ action: "scroll", key: parsed._[2] || "down" });
    const d = res.data || {};
    exitWith(0, `${res.message}: posição ${d.y} de ${d.height} px (janela de ${d.viewport} px)`);
  }

  if (sub === "wait") {
    const selector = parsed._[2];
    const text = typeof parsed.text === "string" ? parsed.text : undefined;
    if (!selector && !text) exitWith(1, 'error: usage: calixto portal wait <portal> <selector> [--timeout s]  |  calixto portal wait <portal> --text "Pronto"');
    const seconds = Number(parsed.timeout);
    const res = await act({ action: "wait", ...(selector ? { selector } : {}), ...(text ? { text } : {}), ...(Number.isFinite(seconds) && seconds > 0 ? { timeoutMs: Math.round(seconds * 1000) } : {}) });
    exitWith(0, res.message);
  }

  if (sub === "eval") {
    const expression = parsed._.slice(2).join(" ");
    if (!expression) exitWith(1, 'error: usage: calixto portal eval <portal> "document.title"');
    const res = await act({ action: "eval", expression });
    console.log(JSON.stringify(res.data, null, 2));
    return;
  }

  exitWith(1, `error: unknown portal subcommand '${sub}'. Valid: list | create | navigate | text | elements | links | snapshot | click | fill | press | scroll | wait | eval | console | screenshot`);
}

async function handleLock(client, args) {
  const workspaceId = await resolveWorkspaceId(client);
  const parsed = parseNamedArgs(args);
  const sub = parsed._[0];

  if (sub === "acquire") {
    const file = parsed._[1];
    const agentId = parsed.agent || terminalId || "cli_operator";
    if (!file) exitWith(1, "Uso: calixto lock acquire <filePath> [--agent <agentId>]");

    const res = await client.request("fileLock.acquire", { workspaceId, filePath: file, agentId });
    if (res.ok) {
      exitWith(0, `Lock adquirido com sucesso para '${file}' pelo agente '${agentId}'.`);
    } else {
      exitWith(4, res.error || "Lock negado.");
    }
  }

  if (sub === "release") {
    const file = parsed._[1];
    const agentId = parsed.agent || terminalId || "cli_operator";
    if (!file) exitWith(1, "Uso: calixto lock release <filePath> [--agent <agentId>]");

    const res = await client.request("fileLock.release", { workspaceId, filePath: file, agentId });
    if (res.ok) {
      exitWith(0, `Lock liberado para '${file}'.`);
    } else {
      exitWith(1, `Nenhum lock ativo encontrado para '${file}' e agente '${agentId}'.`);
    }
  }

  if (sub === "list" || !sub) {
    const list = await client.request("fileLock.list", { workspaceId });
    if (list.length === 0) exitWith(0, "Nenhum lock de arquivo ativo.");
    console.log(`Locks ativos (${list.length}):`);
    for (const l of list) {
      console.log(`  - ${l.filePath} (por: ${l.agentId}, expira em: ${l.expiresAt})`);
    }
    return;
  }

  exitWith(1, `Subcomando desconhecido: lock ${sub}`);
}

async function handleAccounts(client, args) {
  const parsed = parseNamedArgs(args);
  const sub = parsed._[0] || "list";

  if (sub === "list" || sub === "ls") {
    const list = await client.request("account.list", { provider: parsed.provider });
    if (list.length === 0) exitWith(0, "Nenhuma conta registrada.");
    console.log(`Contas registradas (${list.length}):`);
    for (const a of list) {
      const activeMark = a.active ? " [*ATIVA*]" : "";
      console.log(`  ${a.id} — "${a.name}" [${a.provider.toUpperCase()}] ID: ${a.nonSecretId} (${a.status})${activeMark}`);
    }
    return;
  }

  if (sub === "active" || sub === "set-active") {
    const id = parsed._[1];
    if (!id) exitWith(1, "Uso: calixto account active <id>");
    const res = await client.request("account.setActive", { id });
    exitWith(0, `Conta '${res.name}' agora é a conta ativa para o provedor '${res.provider}'.`);
  }

  if (sub === "login") {
    const provider = parsed._[1];
    if (!provider) exitWith(1, "Uso: calixto account login <anthropic|google|openai|github>");
    try {
      const cmd = await client.request("account.triggerLogin", { provider });
      console.log(`Iniciando fluxo oficial de autenticação CLI para ${provider}:`);
      console.log(`  Comando: ${cmd.command}`);
      console.log(`  Descrição: ${cmd.description}`);
    } catch {
      exitWith(1, `Provedor '${provider}' não suporta fluxo de login oficial CLI ou comando não configurado.`);
    }
    return;
  }

  exitWith(1, `Subcomando desconhecido: account ${sub}`);
}

async function handleRuntimes(client, args) {
  const parsed = parseNamedArgs(args);
  const sub = parsed._[0] || "list";

  if (sub === "list") {
    const runtimes = await client.request("runtime.list", {});
    console.log(`Ambientes de Execução Suportados (${runtimes.length}):`);
    for (const r of runtimes) {
      const status = r.available ? "DISPONÍVEL" : "INDISPONÍVEL";
      console.log(`  [${status}] ${r.id} — ${r.name}`);
      console.log(`    Capacidades: ${r.capabilities.join(", ")}`);
      if (r.limitations.length > 0) {
        console.log(`    Limitações: ${r.limitations.join(", ")}`);
      }
    }
    return;
  }

  if (sub === "detect") {
    const id = parsed._[1];
    if (!id) exitWith(1, "Uso: calixto runtime detect <local|wsl|tmux|docker|ssh>");
    const res = await client.request("runtime.detect", { runtime: id });
    console.log(`Detecção do runtime '${id}': ${res.available ? "Disponível" : "Indisponível"}`);
    if (res.version) console.log(`Versão: ${res.version}`);
    if (res.details) console.log(`Detalhes:\n${JSON.stringify(res.details, null, 2)}`);
    return;
  }

  exitWith(1, `Subcomando desconhecido: runtime ${sub}`);
}

function printUsage() {
  console.log(`Calixto AI - Official CLI
Gerenciamento autônomo e coordenação de nós, agentes, notas, tarefas, portais e credenciais.

USO:
  calixto <comando> [subcomando] [opções]

COORDENAÇÃO DE AGENTES:
  recruit "Nome" [--preset <p>] [--role <r>]   Recruta um novo agente e conecta ao canvas
  dismiss "Nome"                               Remove o agente recrutado e suas conexões
  connect "De" "Para" [--kind <tipo>]          Conecta nós/agentes/notas (aceita nomes ou IDs)
  role assign <terminal> "Responsabilidade"    Dá uma função (nova, salva ou embutida) a um terminal/agente ligado
  role list|create|show                        Responsabilidades salvas e papéis embutidos
  preset list                                  Lista presets de agentes e modelos suportados
  list / ls                                    Visão geral completa de nós, agentes e fios
  portal create <url>                          Abre um navegador no canvas, ao lado do terminal
  portal text|links|elements [portal]          Lê a página: texto, links, elementos clicáveis com seletor
  portal click|fill|press|scroll|wait <portal> Interage: clicar (--text "Entrar"), preencher, teclas, rolar, esperar
  portal console|screenshot|eval <portal>      QA: erros do console/rede, imagem da página, JavaScript
  portal list|navigate|snapshot                Lista portais, navega, árvore de acessibilidade

COMUNICAÇÃO E NOTAS:
  ask "Agente" "prompt" [--timeout s]        Envia e devolve a saída real do agente
  ask "Agente" --raw "2\\n"                  Entrada bruta (escapes: \\n Enter, \\t Tab, \\e ESC, \\xNN byte)
  ask --batch '{"A":"p1","B":"p2"}'          Vários agentes em paralelo; JSON [{name, output|error}]
  note create ["texto"] [--name N] [--color C]   Cria nota ligada a este terminal
  note read "Nome" [offset limite]           Lê com números de linha
  note write|edit|stack|unstack|delete ...   Escrever, substituir trecho, fichário, apagar (notas locked são só leitura)
  debug                                      Diagnostica pipe, token, workspace e daemon

COMANDOS ADICIONAIS:
  component(s) list [--type <kind>]       Lista nós/componentes no workspace
  agent(s) list                           Lista os agentes registrados
  agent get <id|nome>                     Consulta status e última saída do agente
  agent create --name <nome> [opções]     Cria um novo agente no canvas
  agent stop <id|nome>                    Encerra e remove o agente
  task send <alvo> <prompt> [--async]     Envia uma tarefa para um agente
  task result <taskId>                    Consulta o resultado de uma tarefa
  tasks list [--status <status>]          Lista tarefas e tarefas pendentes
  task workflow --title <t> [opções]      Dispara fluxo coordenado (Líder->Dev->QA->Revisor->Líder)
  notes list                              Lista notas Markdown compartilhadas
  notes read <id|titulo>                  Lê conteúdo da nota
  notes write <id|titulo> <texto>         Atualiza nota e registra nova versão no histórico
  lock acquire|release|list <arquivo>     Gerencia locks cooperativos de arquivos
  account list|active|login               Gerencia contas de IA e credenciais seguras
  runtime list|detect <nome>              Inspeciona ambientes de execução (Local, WSL, tmux, Docker, SSH)

CÓDIGOS DE SAÍDA:
  0: Sucesso | 1: Argumentos inválidos | 2: Não encontrado | 3: Autenticação | 4: Permissão negada | 5: Erro de daemon
`);
}

async function main() {
  const argv = process.argv.slice(2);
  const command = argv[0];

  if (!command || command === "--help" || command === "-h" || command === "help") {
    printUsage();
    process.exit(command ? 0 : 1);
  }

  let client;
  try {
    client = await connectToDaemon(pipe, token);
  } catch (err) {
    exitWith(err.exitCode ?? 5, `Erro de conexão com o daemon: ${err.message}`);
  }

  try {
    switch (command) {
      case "recruit":
        await handleRecruit(client, argv.slice(1));
        break;
      case "dismiss":
        await handleDismiss(client, argv.slice(1));
        break;
      case "role":
      case "roles":
        await handleRole(client, argv.slice(1));
        break;
      case "preset":
      case "presets":
        await handlePreset(client, argv.slice(1));
        break;
      case "portal":
      case "portals":
        await handlePortal(client, argv.slice(1));
        break;
      case "list":
      case "ls":
        await handleList(client, argv.slice(1));
        break;
      case "component":
      case "components":
      case "nodes":
        await handleComponents(client, argv.slice(1));
        break;
      case "agent":
      case "agents":
        await handleAgents(client, argv.slice(1));
        break;
      case "task":
      case "tasks":
      case "ask":
        if (command === "ask") {
          await handleTasks(client, ["send", ...argv.slice(1)]);
        } else {
          await handleTasks(client, argv.slice(1));
        }
        break;
      case "check":
        await handleAgents(client, ["check", ...argv.slice(1)]);
        break;
      case "note":
      case "notes":
        await handleNotes(client, argv.slice(1), command === "note");
        break;
      case "debug":
        await handleDebug(client);
        break;
      case "arrange":
        await handleArrange(client, argv.slice(1));
        break;
      case "notify":
        await handleNotify(client, argv.slice(1));
        break;
      case "connect":
        await handleConnect(client, argv.slice(1));
        break;
      case "lock":
      case "locks":
        await handleLock(client, argv.slice(1));
        break;
      case "account":
      case "accounts":
        await handleAccounts(client, argv.slice(1));
        break;
      case "runtime":
      case "runtimes":
        await handleRuntimes(client, argv.slice(1));
        break;
      default:
        console.error(`Comando desconhecido: '${command}'`);
        printUsage();
        process.exit(1);
    }
  } catch (err) {
    exitWith(err.exitCode ?? 5, `Erro: ${err.message}`);
  } finally {
    client.close();
  }
}

main();
