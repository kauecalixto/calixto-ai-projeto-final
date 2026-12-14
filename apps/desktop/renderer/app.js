
// Idioma da interface (Calixto Language Engine): preferência salva → idioma do sistema → inglês.
// Enquanto o idioma for o português original, nada na página é alterado.
window.CalixtoI18n?.init();
// Os textos nativos (menu, caixas de erro) seguem o idioma da interface: avisa agora e a cada troca.
const syncNativeLang = () => {
  try {
    void window.calixto?.setUiLanguage?.(window.CalixtoI18n?.getLang());
  } catch {
    // sem ponte nativa (teste isolado): nada a fazer
  }
};
syncNativeLang();
window.CalixtoI18n?.onChange(syncNativeLang);

// ---- Idioma de cada agente (indicador) e original/tradução (showOriginal) ------------------------------------------
// Configurações do Language Engine (as mesmas do daemon): lidas no início e a cada mudança na aba Idioma.
let langCfg = null;
const SHELL_MODEL_RE = /^(?:shell|powershell|pwsh|cmd|bash|zsh|sh|terminal)(?:[-_ ].*)?$/i;

/** Mesma regra do daemon (agentLangFor): idioma escolhido para o agente; shell = original; senão o padrão. Null = tradução desligada. */
function agentLangOf(name, model) {
  if (!langCfg || !langCfg.enabled) return null;
  const own = Object.hasOwn(langCfg.agentLangs ?? {}, name) ? langCfg.agentLangs[name] : undefined;
  if (own) return own;
  if (model && SHELL_MODEL_RE.test(String(model).trim())) return "original";
  return langCfg.defaultAgentLang ?? "en";
}

/** Selo com o idioma de trabalho do agente (EN, ES...; "—" = recebe o texto como foi escrito). Null se a tradução está desligada. */
function makeLangChip(name, model) {
  const lang = agentLangOf(name, model);
  if (!lang) return null;
  const chip = document.createElement("span");
  chip.className = "lang-chip";
  chip.setAttribute("data-no-i18n", ""); // o texto e a dica são escritos aqui, já no idioma atual
  chip.dataset.agent = name;
  if (lang === "original") {
    chip.textContent = "—";
    chip.classList.add("lang-chip-off");
    chip.title = tr("Sem tradução: este agente recebe o texto como foi escrito");
  } else {
    chip.textContent = String(lang).toUpperCase();
    chip.title = tr("Idioma do agente: {lang}", { lang: window.CalixtoI18n?.NATIVE_NAME?.[lang] ?? lang });
  }
  return chip;
}

/** Reescreve os selos de todos os cartões de agente (depois de mudar a configuração ou o idioma da interface). */
function refreshLangChips() {
  for (const old of document.querySelectorAll(".lang-chip")) old.remove();
  for (const node of state.nodes ?? []) {
    if (node.kind !== "agent") continue;
    const agent = state.agents?.find?.((a) => a.nodeId === node.id);
    const name = agent?.name ?? node.payload?.name;
    if (!name) continue;
    const chip = makeLangChip(name, node.payload?.model ?? agent?.model);
    if (!chip) continue;
    document.querySelector(`.canvas-card[data-id="${node.id}"] .node-title-group`)?.append(chip);
    document.querySelector(`.canvas-card[data-id="${node.id}"] .chat-head`)?.append(chip.cloneNode(true));
  }
}

/** Botão pequeno que alterna o texto de uma bolha entre duas versões (traduzido/original). */
const addOriginalToggle = (bubbleEl, opts) => addOriginalToggleImpl(bubbleEl, opts, tr);

/** Texto montado em JavaScript (com {parâmetros}): traduzido pelo idioma atual; sem i18n, devolve o português. */
const tr = (source, params) =>
  window.CalixtoI18n
    ? window.CalixtoI18n.t(source, params)
    : source.replace(/\{(\w+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? String(params[k]) : m));
// Abertura animada: o processo principal pede com ?splash=1 (testes de interface não pedem). Cobre só o carregamento: some quando o app está pronto.
const startupFx = new URLSearchParams(location.search).get("splash") === "1"
  ? playStartup({ sub: tr("Preparando seu espaço de trabalho…"), reduced: Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) })
  : null;
// Contagens e mensagens escritas pelo app não passam pelo tradutor de DOM: ao trocar o idioma, são escritas de novo.
window.CalixtoI18n?.onChange(() => {
  try {
    for (const b of document.querySelectorAll(".chat-bubble[data-ts]")) b.title = formatDateTime(uiTag(), Number(b.dataset.ts));
    updateNodeCount();
    updateTerminalCount();
    if (usageData) {
      renderUsageRings();
      renderUsageCards();
    }
    for (const li of document.querySelectorAll("#list li")) {
      const n = Number(li.querySelector(".ws-badge-n")?.textContent);
      if (n) paintWorkspaceBadge(li, n);
    }
    renderActiveTerminalOutput();
    assistant?.relabel();
    assistantKeys?.relabel();
  } catch {
    // a tela ainda não terminou de carregar: a próxima renderização já usa o idioma novo
  }
});

async function toggleCardExpansion(node, card) {
  const isExpanded = card.classList.toggle("expanded");
  if (isExpanded) {
    node._preExpandW = node.w;
    node._preExpandH = node.h;
    node.w = Math.max(880, Math.min(1100, Math.round(els.viewport.clientWidth * 0.75)));
    node.h = Math.max(540, Math.min(750, Math.round(els.viewport.clientHeight * 0.75)));
  } else {
    node.w = node._preExpandW || 640;
    node.h = node._preExpandH || 420;
  }
  card.style.width = `${node.w}px`;
  card.style.height = `${node.h}px`;
  await call("node.move", {
    workspaceId: state.activeId,
    id: node.id,
    x: node.x,
    y: node.y,
    w: node.w,
    h: node.h,
  }).catch(() => {});

  const termId = node.payload?.terminalId;
  const entry = state.xtermMap?.get(termId);
  if (entry?.fitAddon) {
    requestAnimationFrame(() => {
      try {
        entry.fitAddon.fit();
        const cols = entry.term.cols || 80;
        const rows = entry.term.rows || 24;
        call("terminal.resize", {
          workspaceId: state.activeId,
          terminalId: termId,
          cols,
          rows,
        }).catch(() => {});
      } catch {}
    });
  }
}

import { renderAnsiToDom } from "./ansi.js";
import { addOriginalToggle as addOriginalToggleImpl } from "./original-toggle.js";
import { cleanAgentReply as cleanAgentReplyImpl } from "./reply-clean.js";
import { formatBytes as fmtBytes, formatDateTime, formatNumber, formatRelative } from "./format.js";
import { createCommFx } from "./comm-fx.js";
import { playFarewell } from "./farewell.js";
import { playStartup } from "./startup.js";
import { createAssistant } from "./assistant.js";
import { createKeyManager } from "./assistant-keys.js";
import DEFAULT_CATALOG from "./models-catalog.js";

// Renderer: untrusted by design. It can only call window.calixto.invoke / startupInfo / onEvent (see preload.cjs).
// Everything is written with textContent and CSSOM, never innerHTML: workspace names and shell data are data, not markup.

const api = window.calixto;

// Configurações guardadas antes da mudança de nome (opencanvas_*): copia para as chaves novas uma vez e não sobrescreve nada.
try {
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith("opencanvas_")) continue;
    const next = "calixto_" + key.slice("opencanvas_".length);
    if (localStorage.getItem(next) === null) localStorage.setItem(next, localStorage.getItem(key));
  }
} catch {
  // sem localStorage: segue com os padrões
}

// Discrete zoom levels [0.1, 3]
const ZOOM_LEVELS = [0.1, 0.2, 0.3, 0.5, 0.75, 1, 1.25, 1.5, 2, 3];
const PAN_STEP_PX = 120;
const SAVE_DELAY_MS = 400;

const $ = (id) => document.getElementById(id);
// Painel do Assistente (conversa com o agent.loop do daemon). Criado mais abaixo; as telas só chamam refresh() com `?.`.
let assistant = null;
let assistantKeys = null;

const els = {
  banner: $("banner"),
  form: $("new-form"),
  name: $("new-name"),
  list: $("list"),
  title: $("title"),
  status: $("status"),
  camera: $("camera"),
  nodeCount: $("node-count"),
  terminalCount: $("terminal-count"),
  viewport: $("viewport"),
  world: $("world"),
  connectionsSvg: $("connections-svg"),
  nodesContainer: $("nodes-container") || $("world"),
  terminalPanel: $("terminal-panel"),
  terminalSelect: $("terminal-select"),
  terminalShell: $("terminal-shell"),
  terminalCreate: $("terminal-create"),
  terminalKill: $("terminal-kill"),
  terminalOutput: $("terminal-output"),
  terminalInput: $("terminal-input"),
  terminalForm: $("terminal-input-form"),
  // Modal
  agentModel: $("agent-model"),
  catalogRefreshBtn: $("catalog-refresh-btn"),
  toolbarAddTerminal: $("toolbar-add-terminal"),
  toolbarResetCamera: $("toolbar-reset-camera"),
  sidebar: $("sidebar"),
  toggleSidebarBtn: $("toggle-sidebar-btn"),
  toggleTerminalBtn: $("toggle-terminal-btn"),
  terminalMinimize: $("terminal-minimize"),
  workspaceCount: $("workspace-count"),
  floatingDock: $("floating-dock"),
  zoomWidget: $("zoom-widget"),
};


// ----------------------------------------------------
// Official Model Catalog & Provider Manager
// ----------------------------------------------------
let activeCatalog = DEFAULT_CATALOG;

function getCatalogModel(modelId) {
  if (!modelId || !activeCatalog?.models) return null;
  return activeCatalog.models.find((m) => m.id === modelId || m.officialId === modelId) || null;
}

function renderModelOptions() {
  if (!els.agentModel || !activeCatalog?.categories || !activeCatalog?.models) return;
  const currentVal = els.agentModel.value;
  els.agentModel.innerHTML = "";

  for (const cat of activeCatalog.categories) {
    const modelsInCat = activeCatalog.models.filter((m) => m.categoryId === cat.id);
    if (modelsInCat.length === 0) continue;

    const optgroup = document.createElement("optgroup");
    optgroup.label = cat.label;

    for (const m of modelsInCat) {
      const option = document.createElement("option");
      option.value = m.id;
      if (!m.available) {
        option.disabled = true;
        option.textContent = `⛔ ${m.name} — [Indisponível: ${m.disabledReason}]`;
      } else {
        option.textContent = `${m.icon ? m.icon + " " : ""}${m.name}`;
      }
      optgroup.appendChild(option);
    }
    els.agentModel.appendChild(optgroup);
  }

  // Preserve selection if valid and not disabled, otherwise choose first enabled
  if (currentVal && Array.from(els.agentModel.options).some((o) => o.value === currentVal && !o.disabled)) {
    els.agentModel.value = currentVal;
  } else {
    const firstEnabled = Array.from(els.agentModel.options).find((o) => !o.disabled);
    if (firstEnabled) els.agentModel.value = firstEnabled.value;
  }
}

async function refreshCatalog() {
  try {
    const custom = localStorage.getItem("calixto_custom_catalog");
    if (custom) {
      try {
        const parsed = JSON.parse(custom);
        if (parsed.models && parsed.categories) {
          activeCatalog = parsed;
          renderModelOptions();
          setStatus("catálogo personalizado carregado", "saved");
          return;
        }
      } catch {
        // fallback
      }
    }

    try {
      const fresh = await import(`./models-catalog.js?t=${Date.now()}`);
      if (fresh?.default?.models) {
        activeCatalog = fresh.default;
      }
    } catch {
      activeCatalog = DEFAULT_CATALOG;
    }
    renderModelOptions();
    setStatus("catálogo de modelos atualizado com sucesso", "saved");
  } catch (err) {
    setStatus("erro ao atualizar catálogo", "error");
  }
}

els.list.setAttribute("role", "listbox");
els.list.setAttribute("aria-label", "Lista de workspaces");

const state = {
  workspaces: [],
  activeId: null,
  camera: { x: 0, y: 0, zoom: 1 },
  nodes: [],
  agents: [],
  connections: [],
  terminals: [],
  activeTerminalId: null,
  terminalOutputs: new Map(),
  // Saída com as sequências de cor, guardada só até o xterm do nó existir (ele nasce no primeiro renderNodes).
  terminalRaw: new Map(),
  wsTerminalCounts: new Map(), // workspaceId -> terminais rodando (badge da barra lateral)
  xtermMap: new Map(),
  saveTimer: null,
  dirty: false,
  selectedNodeId: null,
  // Interaction state
  isPanning: false,
  panStart: { x: 0, y: 0 },
  connectingSourceId: null,
  selectedPreset: "none",
  selectedNodeIds: new Set(),
  nodeClipboard: null,
  undoStack: [],
  redoStack: [],
};

function stripAnsi(text) {
  if (!text) return "";
  return text
    // 1. Remove complete OSC sequences: ESC ] ... (BEL \x07 or ST \x1b\)
    .replace(/\x1B\][^\x07\x1B]*(?:\x07|\x1B\\)/g, "")
    // 2. Remove CSI / ANSI escape sequences: ESC [ ... [@-~]
    .replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, "")
    // 3. Remove standalone VT100 control sequences: ESC [@-Z\-_]
    .replace(/\x1B[@-Z\\-_]/g, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1A\x1C-\x1F]/g, "");
}

/**
 * Nudges a new node to the nearest free spot so nodes created from the dock never land on top of each other
 * (new nodes sit beside the existing ones).
 */
function freeSpot(x, y, w, h) {
  // folga suficiente para o cabo (fio) entre dois nós ficar visível
  const gap = 160;
  const hits = (px, py) =>
    (state.nodes || []).some(
      (n) => px < n.x + n.w + gap && px + w + gap > n.x && py < n.y + n.h + gap && py + h + gap > n.y,
    );
  if (!hits(x, y)) return { x, y };
  for (let ring = 1; ring < 40; ring++) {
    const step = ring * 60;
    for (const [dx, dy] of [[step, 0], [0, step], [-step, 0], [0, -step], [step, step], [-step, step], [step, -step], [-step, -step]]) {
      if (!hits(x + dx, y + dy)) return { x: Math.round(x + dx), y: Math.round(y + dy) };
    }
  }
  return { x, y };
}

async function call(method, params) {
  if (method === "node.add" && params && params.exact) {
    // área desenhada pelo usuário: fica exatamente onde ele desenhou (sem procurar vaga ao lado)
    const { exact, ...rest } = params;
    params = rest;
  } else if (method === "node.add" && params && params.workspaceId === state.activeId && Number.isFinite(params.x) && Number.isFinite(params.y)) {
    params = { ...params, ...freeSpot(params.x, params.y, params.w ?? 320, params.h ?? 220) };
  }
  const reply = await api.invoke(method, params ?? {});
  if (!reply || reply.ok !== true) {
    const error = new Error(reply?.error?.message ?? "request failed");
    error.code = reply?.error?.code ?? "INTERNAL";
    throw error;
  }
  // A node that lands outside the visible area is useless: bring the camera to it (new nodes always stay in view).
  if (method === "node.add" && params?.workspaceId === state.activeId && reply.result?.id) revealNode(reply.result);
  return reply.result;
}

function revealNode(node) {
  if (!els.viewport || !node || !Number.isFinite(node.x)) return;
  const { x, y, zoom } = state.camera;
  const vw = els.viewport.clientWidth;
  const vh = els.viewport.clientHeight;
  if (!vw || !vh) return;
  const margin = 24;
  const left = (node.x - x) * zoom;
  const top = (node.y - y) * zoom;
  const right = left + node.w * zoom;
  const bottom = top + node.h * zoom;
  if (left >= margin && top >= margin && right <= vw - margin && bottom <= vh - margin) return;
  state.camera.x = Math.round(node.x + node.w / 2 - vw / (2 * zoom));
  state.camera.y = Math.round(node.y + node.h / 2 - vh / (2 * zoom));
  renderCamera();
  scheduleSave();
}

function setStatus(text, kind) {
  els.status.textContent = text;
  els.status.dataset.state = kind;
}

// ----------------------------------------------------
// Saída de terminal: agrupada por quadro e com buffers limitados (evita travar com saída grande)
// ----------------------------------------------------
const TERMINAL_TEXT_LIMIT = 200_000; // caracteres de texto puro guardados por terminal
const TERMINAL_RAW_LIMIT = 1_000_000; // saída bruta guardada só até o xterm do nó existir
const MIRROR_INTERVAL_MS = 250; // espelho de texto/dock: não precisa acompanhar cada pedaço
const GPU_TERMINAL_BUDGET = 12; // terminais desenhados por WebGL ao mesmo tempo
const BACKGROUND_WRITE_MS = 400; // terminais por DOM sem foco, quando há mais terminais que o orçamento de GPU
const gpuTerminals = new Set();
const MIRROR_BACKGROUND_BUDGET = 3; // terminais fora de foco regravados por ciclo
const MIRROR_BACKGROUND_TAIL_CHARS = 6_000;
const MIRROR_TAIL_CHARS = 20_000; // o espelho é só a cauda: regravar 200 mil caracteres a cada quadro de um TUI custava ~30% do processador
const pendingTerminalData = new Map(); // id -> { workspaceId, chunks }
const dirtyMirrors = new Set();
let terminalFlushFrame = 0;
let mirrorTimer = 0;

// Quando cada terminal escreveu por último: é daí que sai o "trabalhando / ocioso" do agente (o estado gravado no banco nunca muda sozinho).
const lastTerminalOutput = new Map();

// Terminais que o PRÓPRIO app vai encerrar (fechar nó, reiniciar): o código de saída forçado deles não é um erro do usuário.
const closingTerminals = new Set();
const FORCED_EXIT_CODE = -1073741510; // 0xC000013A: processo encerrado à força (Windows)
function expectExit(terminalId) {
  if (!terminalId) return;
  closingTerminals.add(terminalId);
  setTimeout(() => closingTerminals.delete(terminalId), 15_000);
}
const ACTIVE_WINDOW_MS = 2500;

function queueTerminalData(id, workspaceId, data) {
  lastTerminalOutput.set(id, Date.now());
  let entry = pendingTerminalData.get(id);
  if (!entry) pendingTerminalData.set(id, (entry = { workspaceId, chunks: [] }));
  entry.chunks.push(data);
  if (!terminalFlushFrame) terminalFlushFrame = requestAnimationFrame(flushTerminalData);
}

const lastXtermWrite = new Map();
let deferredFlushTimer = 0;

/**
 * Passando do orçamento de GPU, os terminais sem foco que ficaram no desenho por DOM (bem mais caro) recebem a saída
 * em lotes: o texto não se perde, só chega ao xterm no máximo a cada BACKGROUND_WRITE_MS em vez de a cada quadro.
 */
function shouldDeferXtermWrite(id, now) {
  if (id === state.activeTerminalId) return false;
  const entry = state.xtermMap?.get(id);
  if (!entry?.term || gpuTerminals.has(entry.term)) return false;
  if ((state.xtermMap?.size ?? 0) <= GPU_TERMINAL_BUDGET) return false;
  return now - (lastXtermWrite.get(id) ?? 0) < BACKGROUND_WRITE_MS;
}

function flushTerminalData() {
  terminalFlushFrame = 0;
  const now = performance.now();
  let deferred = false;
  for (const [id, { chunks }] of pendingTerminalData) {
    if (shouldDeferXtermWrite(id, now)) {
      deferred = true;
      continue;
    }
    pendingTerminalData.delete(id);
    lastXtermWrite.set(id, now);
    const data = chunks.join("");
    // 1. Bytes brutos (com cores) direto para o xterm: uma escrita por quadro
    const xtermEntry = state.xtermMap?.get(id);
    if (xtermEntry?.term) {
      try {
        xtermEntry.term.write(data);
      } catch {}
    } else {
      state.terminalRaw.set(id, ((state.terminalRaw.get(id) ?? "") + data).slice(-TERMINAL_RAW_LIMIT));
    }
    // 2. Texto limpo (OSC/CSI removidos), sempre só a cauda
    const next = ((state.terminalOutputs.get(id) ?? "") + stripAnsi(data)).slice(-TERMINAL_TEXT_LIMIT);
    state.terminalOutputs.set(id, next);
    dirtyMirrors.add(id);
  }
  if (deferred && !deferredFlushTimer) {
    deferredFlushTimer = setTimeout(() => {
      deferredFlushTimer = 0;
      if (!terminalFlushFrame) terminalFlushFrame = requestAnimationFrame(flushTerminalData);
    }, BACKGROUND_WRITE_MS);
  }
  if (!mirrorTimer && dirtyMirrors.size > 0) mirrorTimer = setTimeout(flushMirrors, MIRROR_INTERVAL_MS);
}

const lastMirrorWrite = new Map();

/**
 * O espelho de texto de cada cartão fica fora da tela (leitores de tela e testes). Com dezenas de terminais ativos,
 * regravar todos a cada ciclo (e forçar layout em cada um) ocupava ~70% da thread da interface: o terminal em foco
 * continua a 250 ms, os demais atualizam por orçamento (alguns por ciclo, só a cauda curta) e nada se perde.
 */
function flushMirrors() {
  mirrorTimer = 0;
  const now = Date.now();
  const background = [];
  for (const id of dirtyMirrors) {
    if (state.activeTerminalId === id) writeMirror(id, now, MIRROR_TAIL_CHARS);
    else background.push(id);
  }
  background.sort((a, b) => (lastMirrorWrite.get(a) ?? 0) - (lastMirrorWrite.get(b) ?? 0));
  for (const id of background.slice(0, MIRROR_BACKGROUND_BUDGET)) writeMirror(id, now, MIRROR_BACKGROUND_TAIL_CHARS);
  // o que sobrou fica sujo e entra no próximo ciclo
  if (dirtyMirrors.size > 0 && !mirrorTimer) mirrorTimer = setTimeout(flushMirrors, MIRROR_INTERVAL_MS);
}

function writeMirror(id, now, tailChars) {
  dirtyMirrors.delete(id);
  lastMirrorWrite.set(id, now);
  const full = state.terminalOutputs.get(id) ?? "";
  const text = full.length > tailChars ? full.slice(-tailChars) : full;
  // Dock inferior (terminal ativo): é visível, então rola até o fim
  if (state.activeTerminalId === id) {
    els.terminalOutput.textContent = text;
    els.terminalOutput.scrollTop = els.terminalOutput.scrollHeight;
  }
  // Espelho do cartão do canvas: invisível, não precisa rolar (rolar forçava um layout por terminal)
  const canvasScreen = document.querySelector(`.canvas-terminal-screen[data-terminal-id="${id}"]`);
  if (canvasScreen) canvasScreen.textContent = text;
}

// ----------------------------------------------------
// Configurações (guardadas neste computador, no localStorage; tudo aqui tem efeito real no app)
// ----------------------------------------------------
const SETTINGS_KEY = "calixto_settings";
const SETTINGS_DEFAULTS = {
  terminalFontSize: 13,
  terminalCursor: "block",
  terminalCursorBlink: true,
  terminalScrollback: 1000,
  terminalGpu: true,
  defaultShell: "powershell",
  ropePhysics: true,
  systemNotifications: true,
  canvasBackground: "grid",
  selectionStyle: "dashed",
  focusOnHover: false,
  confirmDeleteNodes: false,
  handCursor: true,
  terminalFontFamily: "cascadia",
  terminalLetterSpacing: 0,
  terminalLineHeight: 1.25,
  terminalTheme: "system",
  restoreAgentSessions: true,
  showUsage: true,
  enableWsl: true,
};

const TERMINAL_FONTS = {
  cascadia: 'Cascadia Code, Consolas, "Courier New", monospace',
  consolas: 'Consolas, "Courier New", monospace',
  lucida: '"Lucida Console", Consolas, monospace',
  courier: '"Courier New", Courier, monospace',
};
const LINE_HEIGHTS = [1, 1.15, 1.25, 1.4, 1.6];

function loadSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "null");
    return sanitizeSettings({ ...SETTINGS_DEFAULTS, ...(raw && typeof raw === "object" ? raw : {}) });
  } catch {
    return { ...SETTINGS_DEFAULTS };
  }
}

/** Valores inválidos (arquivo editado à mão, versão antiga) voltam ao padrão em vez de quebrar o terminal. */
function sanitizeSettings(v, fallback = SETTINGS_DEFAULTS) {
  const int = (x, min, max, d) => (Number.isInteger(x) && x >= min && x <= max ? x : d);
  const d = fallback;
  return {
    terminalFontSize: int(v.terminalFontSize, 10, 24, d.terminalFontSize),
    terminalCursor: ["block", "bar", "underline"].includes(v.terminalCursor) ? v.terminalCursor : d.terminalCursor,
    terminalCursorBlink: typeof v.terminalCursorBlink === "boolean" ? v.terminalCursorBlink : d.terminalCursorBlink,
    terminalScrollback: int(v.terminalScrollback, 500, 50_000, d.terminalScrollback),
    terminalGpu: typeof v.terminalGpu === "boolean" ? v.terminalGpu : d.terminalGpu,
    defaultShell: v.defaultShell === "cmd" ? "cmd" : "powershell",
    ropePhysics: typeof v.ropePhysics === "boolean" ? v.ropePhysics : d.ropePhysics,
    systemNotifications: typeof v.systemNotifications === "boolean" ? v.systemNotifications : d.systemNotifications,
    canvasBackground: ["grid", "dots", "plain"].includes(v.canvasBackground) ? v.canvasBackground : d.canvasBackground,
    selectionStyle: ["dashed", "solid"].includes(v.selectionStyle) ? v.selectionStyle : d.selectionStyle,
    focusOnHover: typeof v.focusOnHover === "boolean" ? v.focusOnHover : d.focusOnHover,
    confirmDeleteNodes: typeof v.confirmDeleteNodes === "boolean" ? v.confirmDeleteNodes : d.confirmDeleteNodes,
    handCursor: typeof v.handCursor === "boolean" ? v.handCursor : d.handCursor,
    terminalFontFamily: Object.hasOwn(TERMINAL_FONTS, v.terminalFontFamily) ? v.terminalFontFamily : d.terminalFontFamily,
    terminalLetterSpacing: int(v.terminalLetterSpacing, 0, 4, d.terminalLetterSpacing),
    terminalLineHeight: LINE_HEIGHTS.includes(v.terminalLineHeight) ? v.terminalLineHeight : d.terminalLineHeight,
    terminalTheme: ["system", "dark", "light"].includes(v.terminalTheme) ? v.terminalTheme : d.terminalTheme,
    restoreAgentSessions: typeof v.restoreAgentSessions === "boolean" ? v.restoreAgentSessions : d.restoreAgentSessions,
    showUsage: typeof v.showUsage === "boolean" ? v.showUsage : d.showUsage,
    enableWsl: typeof v.enableWsl === "boolean" ? v.enableWsl : d.enableWsl,
  };
}

let settings = loadSettings();

function updateSettings(patch) {
  settings = sanitizeSettings({ ...settings, ...patch }, settings);
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // sem armazenamento: a mudança vale só nesta sessão
  }
  applyAppearanceSettings();
  applyTerminalSettings();
  renderConnections();
  renderUsageRings();
}

/** Fundo do canvas, estilo de seleção e cursor de mão: só atributos, o CSS faz o resto. */
function applyAppearanceSettings() {
  const viewport = document.getElementById("viewport");
  if (viewport) viewport.dataset.canvasBg = settings.canvasBackground;
  document.body.dataset.selection = settings.selectionStyle;
  document.body.dataset.handCursor = settings.handCursor ? "on" : "off";
}

/** Aplica fonte/cursor/histórico em todos os terminais já abertos (os novos já nascem com eles). */
function applyTerminalSettings() {
  for (const { term, fitAddon } of state.xtermMap?.values() ?? []) {
    try {
      term.options.fontSize = settings.terminalFontSize;
      term.options.cursorStyle = settings.terminalCursor;
      term.options.cursorBlink = settings.terminalCursorBlink;
      term.options.scrollback = settings.terminalScrollback;
      term.options.fontFamily = TERMINAL_FONTS[settings.terminalFontFamily];
      term.options.letterSpacing = settings.terminalLetterSpacing;
      term.options.lineHeight = settings.terminalLineHeight;
      fitAddon?.fit();
    } catch {
      // terminal já descartado
    }
  }
}

// ----------------------------------------------------
// Uso dos agentes (anéis no rodapé da barra lateral e painel nas Configurações)
// ----------------------------------------------------
const USAGE_META = {
  claude: { name: "Claude Code", glyph: "✺" },
  antigravity: { name: "Antigravity", glyph: "✦" },
  codex: { name: "Codex", glyph: "◎" },
};
const USAGE_ORDER = ["claude", "antigravity", "codex"];
let usageData = null;
let usageTimer = 0;

/** Número no formato do idioma da interface (1.234,5 em pt, 1,234.5 em en...). */
const uiTag = () => (window.CalixtoI18n ? window.CalixtoI18n.LOCALE_TAG[window.CalixtoI18n.getLang()] : "pt-BR") || "pt-BR";
function uiNumber(n, opts) {
  return formatNumber(uiTag(), n, opts);
}

function formatCount(n) {
  if (n >= 1_000_000) return tr("{n} mi", { n: uiNumber(n / 1_000_000, { maximumFractionDigits: 1 }) });
  if (n >= 1_000) return tr("{n} mil", { n: uiNumber(n / 1_000, { maximumFractionDigits: 1 }) });
  return String(n);
}

function relativeTime(iso) {
  if (!iso) return tr("sem atividade na semana");
  return formatRelative(uiTag(), iso);
}

function usageLine(p) {
  if (!p.available) return tr("não encontrado neste computador");
  if (p.unit === "tokens") {
    return tr("{recent} tokens nas últimas 5 h ({messages} mensagens) · {week} na semana", {
      recent: formatCount(p.recent), messages: p.messages, week: formatCount(p.week),
    });
  }
  return p.recent === 1
    ? tr("{recent} sessão nas últimas 5 h · {week} na semana", { recent: p.recent, week: p.week })
    : tr("{recent} sessões nas últimas 5 h · {week} na semana", { recent: p.recent, week: p.week });
}

function ringSvg(percent) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("class", "usage-ring-svg");
  svg.setAttribute("viewBox", "0 0 36 36");
  svg.setAttribute("width", "30");
  svg.setAttribute("height", "30");
  svg.setAttribute("aria-hidden", "true");
  for (const kind of ["track", "value"]) {
    const c = document.createElementNS(ns, "circle");
    c.setAttribute("class", `usage-ring-${kind}`);
    c.setAttribute("cx", "18");
    c.setAttribute("cy", "18");
    c.setAttribute("r", "15");
    c.setAttribute("fill", "none");
    c.setAttribute("stroke-width", "3.5");
    if (kind === "value") {
      c.setAttribute("pathLength", "100");
      c.setAttribute("stroke-linecap", "round");
      c.setAttribute("stroke-dasharray", `${percent ?? 0} 100`);
      c.setAttribute("transform", "rotate(-90 18 18)");
    }
    svg.append(c);
  }
  return svg;
}

function renderUsageRings() {
  const box = document.getElementById("usage-rings");
  if (!box) return;
  const providers = (usageData?.providers ?? []).filter((p) => p.available).sort((a, b) => USAGE_ORDER.indexOf(a.id) - USAGE_ORDER.indexOf(b.id));
  box.hidden = !settings.showUsage || providers.length === 0;
  box.replaceChildren();
  for (const p of providers) {
    const meta = USAGE_META[p.id];
    const item = document.createElement("button");
    item.type = "button";
    item.className = `usage-ring brand-${p.id}`;
    item.dataset.provider = p.id;
    item.title = `${meta.name}: ${usageLine(p)}${p.percent === null ? "" : ` · ${p.percent}% ${p.percentBasis === "cli" ? "do limite (informado pela CLI)" : "do seu pico semanal"}`}`;
    const glyph = document.createElement("span");
    glyph.className = "usage-ring-glyph";
    glyph.textContent = meta.glyph;
    const wrap = document.createElement("span");
    wrap.className = "usage-ring-wrap";
    wrap.append(ringSvg(p.percent), glyph);
    const pct = document.createElement("span");
    pct.className = "usage-pct";
    pct.textContent = p.percent === null ? "—" : `${p.percent}%`;
    item.append(wrap, pct);
    item.addEventListener("click", () => openSettings("usage"));
    box.append(item);
  }
}

function renderUsageCards() {
  const box = document.getElementById("settings-usage-agents");
  if (!box) return;
  box.replaceChildren();
  const providers = [...(usageData?.providers ?? [])].sort((a, b) => USAGE_ORDER.indexOf(a.id) - USAGE_ORDER.indexOf(b.id));
  if (providers.length === 0) box.textContent = "Carregando…";
  for (const p of providers) {
    const meta = USAGE_META[p.id];
    const card = document.createElement("div");
    card.className = `usage-card brand-${p.id}`;
    card.dataset.provider = p.id;
    const head = document.createElement("div");
    head.className = "usage-card-head";
    const title = document.createElement("strong");
    title.textContent = `${meta.glyph} ${meta.name}`;
    const pct = document.createElement("span");
    pct.className = "usage-card-pct";
    pct.textContent = p.available && p.percent !== null ? `${p.percent}%` : "—";
    head.append(title, pct);
    const line = document.createElement("small");
    line.textContent = usageLine(p);
    const sub = document.createElement("small");
    sub.textContent = p.available
      ? tr("Última atividade: {when}", { when: relativeTime(p.lastActivity) }) +
        (p.peak > 0
          ? " · " + tr("pico de 5 h: {peak}", { peak: p.unit === "tokens" ? tr("{n} tokens", { n: formatCount(p.peak) }) : tr("{n} sessões", { n: p.peak }) })
          : "")
      : tr("Instale e use a CLI neste computador para ver o consumo aqui.");
    card.append(head, line, sub);
    box.append(card);
  }
}

async function refreshUsage() {
  if (!settings.showUsage && document.getElementById("settings-modal")?.hidden !== false) return;
  try {
    usageData = await call("usage.summary", {});
  } catch {
    return; // daemon sem a leitura de uso: os anéis simplesmente não aparecem
  }
  renderUsageRings();
  renderUsageCards();
}

function startUsagePolling() {
  void refreshUsage();
  clearInterval(usageTimer);
  usageTimer = setInterval(() => {
    if (document.visibilityState === "visible") void refreshUsage();
  }, 60_000);
}

/** "powershell" é o padrão; "cmd" e "wsl" só quando pedidos. */
function normalizeShell(shell) {
  return shell === "cmd" || shell === "wsl" ? shell : "powershell";
}

const WSL_DISTRO_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
let wslCache = null;

/** Distribuições WSL utilizáveis (as internas do Docker Desktop ficam de fora); vazio sem WSL. */
async function listWslDistros() {
  if (!settings.enableWsl) return [];
  if (wslCache && Date.now() - wslCache.at < 30_000) return wslCache.list;
  let list = [];
  try {
    const r = await call("runtime.detect", { runtime: "wsl" });
    list = (r.details?.distros ?? []).filter((n) => typeof n === "string" && WSL_DISTRO_RE.test(n) && !/^docker-desktop/i.test(n));
  } catch {
    list = [];
  }
  wslCache = { at: Date.now(), list };
  return list;
}

/** Preenche o seletor "Executa em" do modal Novo Terminal: Local + uma opção por distribuição WSL. */
async function fillEnvironmentSelect(selected) {
  const select = ntEl("terminal-env-select");
  if (!select) return;
  const distros = await listWslDistros();
  const keep = selected ?? select.value ?? "local";
  select.replaceChildren(new Option("Local (Windows)", "local"));
  for (const name of distros) select.add(new Option(`WSL · ${name}`, `wsl:${name}`));
  if (keep.startsWith("wsl:") && !distros.includes(keep.slice(4))) select.add(new Option(`WSL · ${keep.slice(4)}`, keep));
  select.value = [...select.options].some((o) => o.value === keep) ? keep : "local";
}

/** Escolhe (ou troca) a pasta do projeto ativo pelo seletor nativo e recarrega as árvores de arquivos abertas. */
async function chooseProjectFolder() {
  if (!state.activeId) return;
  let picked;
  try {
    picked = await api.pickDirectory(workspaceDir(state.workspaces.find((w) => w.id === state.activeId)));
  } catch {
    return;
  }
  if (!picked?.path) return;
  try {
    await call("workspace.setDirectory", { workspaceId: state.activeId, directory: picked.path });
    state.workspaces = await call("workspace.list", {});
    renderList();
    renderNodes(); // as árvores de arquivos se recarregam sozinhas ao serem redesenhadas
    showToast(`Pasta do projeto: ${picked.path}`, "success");
  } catch (error) {
    showToast(`Não deu para usar essa pasta: ${error.message || error.code}`, "error");
  }
}

/** Nome da pasta do projeto ativo (último trecho do caminho); vazio se o projeto não tem pasta. */
function projectFolderName() {
  const dir = workspaceDir(state.workspaces.find((w) => w.id === state.activeId));
  return dir ? dir.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || dir : "";
}

/** Nome curto de um modelo, tirado do catálogo ativo (sem catálogo/entrada: o próprio id). */
function modelLabel(id) {
  const entry = (activeCatalog?.models ?? []).find((m) => m.id === id);
  const name = entry?.name ?? id;
  return name.replace(/^(OpenAI|Google|xAI|Anthropic|DeepSeek)\s+/, "").slice(0, 24);
}

function workspaceDir(ws) {
  const dir = ws?.settings?.directory;
  return typeof dir === "string" && dir ? dir : "";
}

function renderList() {
  els.list.replaceChildren();
  if (els.workspaceCount) els.workspaceCount.textContent = String(state.workspaces.length);
  for (const ws of state.workspaces) {
    const li = document.createElement("li");
    li.setAttribute("role", "option");
    li.className = "workspace-item" + (ws.id === state.activeId ? " active" : "");
    li.tabIndex = 0;
    li.dataset.id = ws.id;
    li.setAttribute("aria-selected", String(ws.id === state.activeId));

    const main = document.createElement("span");
    main.className = "ws-main";
    const name = document.createElement("span");
    name.className = "ws-name";
    name.textContent = ws.name;
    main.append(name);
    const dir = workspaceDir(ws);
    if (dir) {
      const sub = document.createElement("small");
      sub.className = "ws-dir";
      sub.textContent = dir;
      sub.title = dir;
      main.append(sub);
    }

    const actions = document.createElement("span");
    actions.className = "ws-actions";
    const rename = document.createElement("button");
    rename.type = "button";
    rename.className = "ws-action ws-rename";
    rename.title = "Renomear projeto";
    rename.setAttribute("aria-label", "Renomear projeto " + ws.name);
    rename.textContent = "✎";
    rename.addEventListener("click", (e) => {
      e.stopPropagation();
      startRenameWorkspace(li, ws);
    });
    const del = document.createElement("button");
    del.type = "button";
    del.className = "ws-action ws-delete";
    del.title = "Remover projeto";
    del.setAttribute("aria-label", "Remover projeto " + ws.name);
    del.textContent = "×";
    del.addEventListener("click", (e) => {
      e.stopPropagation();
      confirmDeleteWorkspace(ws);
    });
    actions.append(rename, del);

    li.append(main, actions);
    paintWorkspaceBadge(li, state.wsTerminalCounts.get(ws.id) ?? 0);
    li.addEventListener("click", () => void select(ws.id));
    li.addEventListener("dblclick", () => startRenameWorkspace(li, ws));
    li.addEventListener("keydown", (event) => {
      if (event.target !== li) return;
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        void select(ws.id);
      } else if (event.key === "Delete") {
        event.preventDefault();
        confirmDeleteWorkspace(ws);
      } else if (event.key === "F2") {
        event.preventDefault();
        startRenameWorkspace(li, ws);
      }
    });
    els.list.append(li);
  }
}

/** Troca o nome da linha por um campo de texto (Electron não tem window.prompt). */
function startRenameWorkspace(li, ws) {
  const nameEl = li.querySelector(".ws-name");
  if (!nameEl || li.querySelector(".ws-rename-input")) return;
  const input = document.createElement("input");
  input.type = "text";
  input.className = "ws-rename-input";
  input.maxLength = 200;
  input.value = ws.name;
  input.setAttribute("aria-label", "Novo nome do projeto");
  nameEl.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const finish = async (save) => {
    if (done) return;
    done = true;
    const next = input.value.trim();
    if (save && next && next !== ws.name) {
      try {
        await call("workspace.rename", { workspaceId: ws.id, name: next });
        state.workspaces = await call("workspace.list", {});
        if (ws.id === state.activeId) els.title.textContent = next;
      } catch (error) {
        setStatus(`erro ao renomear (${error.code ?? "?"})`, "error");
      }
    }
    renderList();
  };
  input.addEventListener("click", (e) => e.stopPropagation());
  input.addEventListener("dblclick", (e) => e.stopPropagation());
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") void finish(true);
    else if (e.key === "Escape") void finish(false);
  });
  input.addEventListener("blur", () => void finish(true));
}

function confirmDeleteWorkspace(ws) {
  showConfirmModal(
    "Remover projeto",
    `“${ws.name}” será removido com todos os nós, notas e terminais dele. Os arquivos da pasta do projeto NÃO são apagados.`,
    () => void deleteWorkspaceNow(ws),
    "Remover",
  );
}

async function deleteWorkspaceNow(ws) {
  try {
    await call("workspace.delete", { workspaceId: ws.id });
  } catch (error) {
    setStatus(`erro ao remover (${error.code ?? "?"})`, "error");
    return;
  }
  state.workspaces = await call("workspace.list", {});
  if (ws.id !== state.activeId) {
    renderList();
    return;
  }
  const next = state.workspaces[0];
  if (next) {
    await select(next.id);
    return;
  }
  // Era o último projeto: volta ao estado vazio.
  state.activeId = null;
  window.__currentWorkspaceId = null;
  state.nodes = [];
  state.connections = [];
  state.agents = [];
  state.terminals = [];
  state.activeTerminalId = null;
  els.title.textContent = "Selecione um Workspace";
  setEnabled(false);
  void assistant?.refresh();
  renderList();
  renderNodes();
  renderTerminals();
  setStatus("nenhum projeto", "saved");
}

/** "Adicionar projeto": escolhe uma pasta no seletor nativo e cria o projeto com o nome dela. */
async function addProjectFromFolder() {
  let picked;
  try {
    picked = await api.pickDirectory("");
  } catch {
    return;
  }
  const dir = picked?.path;
  if (!dir) return;
  const name = dir.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || dir;
  try {
    const ws = await call("workspace.create", { name: name.slice(0, 200), directory: dir });
    state.workspaces = await call("workspace.list", {});
    await select(ws.id);
  } catch (error) {
    setStatus(`erro ao adicionar projeto (${error.code ?? "?"})`, "error");
  }
}

function renderCamera() {
  const { x, y, zoom } = state.camera;
  els.world.style.transform = `translate(${-x * zoom}px, ${-y * zoom}px) scale(${zoom})`;
  // Só a porcentagem de zoom na tela; a posição (x, y) fica na dica.
  els.camera.textContent = `${Math.round(zoom * 100)}%`;
  els.camera.title = `Zoom ${Math.round(zoom * 100)}% · posição ${Math.round(x)}, ${Math.round(y)}`;
}

// ----------------------------------------------------
// Connections (Smooth Bézier / Catenary Curves between Ports)
// ----------------------------------------------------
// Fios (cordas entre os nós):
// 21 pontos entre os CENTROS dos nós, caindo como catenária (folga > distância), spline Catmull-Rom (tensão 1/6) convertida
// em Béziers cúbicas, desenhados POR BAIXO dos nós (só aparecem no vão entre eles).
const ROPE_POINTS = 21;
const ROPE_BEND_RATIO = 1.2; // hipótese: o repositório não mostra os valores exatos de min/max

function ropePoints(x1, y1, x2, y2) {
  const dist = Math.hypot(x2 - x1, y2 - y1);
  const sag = dist * (ROPE_BEND_RATIO - 1) * 1.5;
  const points = [];
  for (let i = 0; i < ROPE_POINTS; i++) {
    const t = i / (ROPE_POINTS - 1);
    points.push([x1 + (x2 - x1) * t, y1 + (y2 - y1) * t + 4 * sag * t * (1 - t)]);
  }
  return points;
}

// Física da corda (Verlet): os pontos intermediários têm inércia, então arrastar um nó faz o fio balançar e assentar.
// As pontas ficam presas aos centros dos nós; o comprimento acompanha a distância (folga ROPE_BEND_RATIO).
// Valores de gravidade/amortecimento são decisão de projeto (ajustados a olho).
const ROPE_GRAVITY = 0.45;
const ROPE_DAMPING = 0.97;
const ROPE_ITERATIONS = 24;
const ROPE_SETTLE_EPSILON = 0.02;
const ropes = new Map(); // connId -> { pts: [{x,y,px,py}], ends: [x1,y1,x2,y2], path, hit }
let ropeFrame = 0;
let ropeLastTime = 0;

function ropeSim(connId, x1, y1, x2, y2) {
  let rope = ropes.get(connId);
  if (!rope) {
    rope = { pts: ropePoints(x1, y1, x2, y2).map(([x, y]) => ({ x, y, px: x, py: y })), ends: [x1, y1, x2, y2], path: null, hit: null };
    ropes.set(connId, rope);
  }
  rope.ends = [x1, y1, x2, y2];
  return rope;
}

/** One physics step; returns how far the rope moved (0 = at rest). */
function stepRope(rope) {
  const [x1, y1, x2, y2] = rope.ends;
  const pts = rope.pts;
  const last = pts.length - 1;
  const segLen = (Math.hypot(x2 - x1, y2 - y1) * ROPE_BEND_RATIO) / last;
  for (let i = 1; i < last; i++) {
    const p = pts[i];
    const vx = (p.x - p.px) * ROPE_DAMPING;
    const vy = (p.y - p.py) * ROPE_DAMPING;
    p.px = p.x;
    p.py = p.y;
    p.x += vx;
    p.y += vy + ROPE_GRAVITY;
  }
  for (let it = 0; it < ROPE_ITERATIONS; it++) {
    pts[0].x = x1; pts[0].y = y1;
    pts[last].x = x2; pts[last].y = y2;
    for (let i = 0; i < last; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy) || 0.0001;
      const k = (d - segLen) / d / 2;
      // pinned ends do not move: the free neighbour takes the whole correction
      const wa = i === 0 ? 0 : 1;
      const wb = i + 1 === last ? 0 : 1;
      const w = wa + wb || 1;
      a.x += dx * k * 2 * (wa / w); a.y += dy * k * 2 * (wa / w);
      b.x -= dx * k * 2 * (wb / w); b.y -= dy * k * 2 * (wb / w);
    }
  }
  pts[0].x = pts[0].px = x1; pts[0].y = pts[0].py = y1;
  pts[last].x = pts[last].px = x2; pts[last].y = pts[last].py = y2;
  let moved = 0;
  for (const p of pts) moved = Math.max(moved, Math.abs(p.x - p.px) + Math.abs(p.y - p.py));
  return moved;
}

function ropeTick(now) {
  ropeFrame = 0;
  const steps = Math.max(1, Math.min(4, Math.round((now - ropeLastTime) / 16.7)));
  ropeLastTime = now;
  let active = false;
  for (const [id, rope] of ropes) {
    if (!rope.path?.isConnected) {
      ropes.delete(id);
      continue;
    }
    let moved = 0;
    for (let i = 0; i < steps; i++) moved = Math.max(moved, stepRope(rope));
    if (moved > ROPE_SETTLE_EPSILON) active = true;
    const d = ropePathD(rope.pts.map((p) => [p.x, p.y]));
    rope.path.setAttribute("d", d);
    rope.hit?.setAttribute("d", d);
  }
  if (active) ropeFrame = requestAnimationFrame(ropeTick);
}

function wakeRopes() {
  if (ropeFrame) return;
  ropeLastTime = performance.now();
  ropeFrame = requestAnimationFrame(ropeTick);
}

function ropePathD(points) {
  const r = (v) => Math.round(v * 10) / 10;
  let d = `M ${r(points[0][0])} ${r(points[0][1])}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const prev = points[Math.max(i - 1, 0)];
    const next = points[Math.min(i + 2, points.length - 1)];
    const c1 = [p0[0] + (p1[0] - prev[0]) / 6, p0[1] + (p1[1] - prev[1]) / 6];
    const c2 = [p1[0] - (next[0] - p0[0]) / 6, p1[1] - (next[1] - p0[1]) / 6];
    d += ` C ${r(c1[0])} ${r(c1[1])}, ${r(c2[0])} ${r(c2[1])}, ${r(p1[0])} ${r(p1[1])}`;
  }
  return d;
}

let wireMenuEl = null;
function closeWireMenu() {
  if (wireMenuEl) wireMenuEl.hidden = true;
}
document.addEventListener("mousedown", (e) => {
  if (wireMenuEl && !wireMenuEl.contains(e.target)) closeWireMenu();
});

function nodeChipLabel(node) {
  if (!node) return { icon: "?", name: "?" };
  const p = node.payload || {};
  const agent = state.agents.find((x) => x.nodeId === node.id);
  const name = agent?.name || p.name || p.title || (p.text ? String(p.text).split(/\r?\n/)[0].slice(0, 24) : "") || node.kind;
  const icon = p.icon || (node.kind === "agent" ? "✺" : node.kind === "terminal" ? ">_" : node.kind === "note" ? "📝" : node.kind === "text" ? "T" : p.type === "portal" ? "🌐" : "📁");
  return { icon, name };
}

/** Pílula do fio: [A] - - - [B] | ✂ (a tesoura apaga a conexão). */
function openWireMenu(clientX, clientY, conn) {
  if (!wireMenuEl) {
    wireMenuEl = document.createElement("div");
    wireMenuEl.id = "wire-menu";
    wireMenuEl.setAttribute("role", "menu");
    document.body.append(wireMenuEl);
  }
  wireMenuEl.replaceChildren();
  const chip = (node) => {
    const { icon, name } = nodeChipLabel(node);
    const el = document.createElement("span");
    el.className = "wire-chip";
    const i = document.createElement("span");
    i.className = "wire-chip-icon";
    i.textContent = icon;
    const n = document.createElement("span");
    n.textContent = name;
    el.append(i, n);
    return el;
  };
  const link = document.createElement("span");
  link.className = "wire-link";
  link.setAttribute("aria-hidden", "true");
  const sep = document.createElement("span");
  sep.className = "wire-sep";
  const item = document.createElement("button");
  item.type = "button";
  item.className = "wire-menu-item";
  item.title = "Apagar conexão";
  item.setAttribute("aria-label", "Apagar conexão");
  item.textContent = "✂";
  item.addEventListener("click", async () => {
    closeWireMenu();
    try {
      captureSnapshot("remoção de conexão");
      await call("connection.delete", { workspaceId: state.activeId, connectionId: conn.id });
      state.connections = state.connections.filter((c) => c.id !== conn.id);
      renderConnections();
      updateNodeContextBar();
      setStatus("desconectado", "saved");
    } catch (err) {
      setStatus(`erro ao desconectar (${err.code})`, "error");
    }
  });
  wireMenuEl.append(
    chip(state.nodes.find((n) => n.id === conn.from)),
    link,
    chip(state.nodes.find((n) => n.id === conn.to)),
    sep,
    item,
  );
  wireMenuEl.hidden = false;
  const w = wireMenuEl.offsetWidth || 260;
  wireMenuEl.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, clientX - w / 2))}px`;
  wireMenuEl.style.top = `${Math.max(8, clientY - 52)}px`;
}

// Animação da comunicação entre agentes: alimentada só pelo evento real `agent.comm` do orquestrador.
const reducedMotionQuery = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
const commFx = createCommFx({
  svg: document.getElementById("comm-fx-svg"),
  findConnection: (a, b) => {
    const c = state.connections.find((x) => x.kind === "comm" && ((x.from === a && x.to === b) || (!x.directed && x.from === b && x.to === a)));
    return c ? { id: c.id, from: c.from, to: c.to } : null;
  },
  label: (phase) => ({ sending: tr("comunicando"), processing: tr("processando"), done: tr("concluído"), pending: tr("aguardando"), failed: tr("falhou") })[phase] ?? phase,
  reducedMotion: () => Boolean(reducedMotionQuery?.matches),
});
window.__commFx = commFx; // só para os testes inspecionarem o que está na tela

function renderConnections() {
  if (!els.connectionsSvg) return;
  const defs = els.connectionsSvg.querySelector("defs");
  els.connectionsSvg.replaceChildren();
  if (defs) els.connectionsSvg.append(defs);

  const nodeMap = new Map(state.nodes.map((n) => [n.id, n]));
  const seen = new Set();

  for (const conn of state.connections) {
    const fromNode = nodeMap.get(conn.from);
    const toNode = nodeMap.get(conn.to);
    if (!fromNode || !toNode) continue;

    const ends = [fromNode.x + fromNode.w / 2, fromNode.y + fromNode.h / 2, toNode.x + toNode.w / 2, toNode.y + toNode.h / 2];
    // Com a física desligada o fio é a curva parada (sem simulação nem animação).
    const rope = settings.ropePhysics ? ropeSim(conn.id, ...ends) : null;
    const d = ropePathD(rope ? rope.pts.map((p) => [p.x, p.y]) : ropePoints(...ends));

    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", d);
    // Fio de/para uma nota é só referência: fica quase apagado (nota compartilhada com muitos agentes vira teia) e acende ao selecionar ou passar o mouse.
    const touchesNote = fromNode.kind === "note" || toNode.kind === "note";
    path.setAttribute("class", touchesNote ? "connection-line connection-wire note-wire" : "connection-line connection-wire");
    path.dataset.connId = conn.id;
    path.dataset.kind = conn.kind;

    // Área de clique mais larga (tolerância de ~8 px de cada lado) que acende o fio ao passar o mouse.
    const hit = document.createElementNS("http://www.w3.org/2000/svg", "path");
    hit.setAttribute("d", d);
    hit.setAttribute("class", "connection-hit");
    hit.dataset.connId = conn.id;
    hit.addEventListener("mouseenter", () => path.classList.add("hover"));
    hit.addEventListener("mouseleave", () => path.classList.remove("hover"));
    hit.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      openWireMenu(e.clientX, e.clientY, conn);
    });

    els.connectionsSvg.append(path, hit);
    if (rope) {
      rope.path = path;
      rope.hit = hit;
      seen.add(conn.id);
    }
  }
  for (const id of ropes.keys()) if (!seen.has(id)) ropes.delete(id);
  wakeRopes();
  markLinkedWires();
  commFx.reapply(); // os fios são elementos novos: repõe as classes de estado da comunicação
}

// ----------------------------------------------------
// Terminal & Node Lifecycle & Clean Deletion (Zero Errors)
// ----------------------------------------------------
async function deleteNodeAndTerminal(nodeId) {
  if (!state.activeId || !nodeId) return;
  const node = state.nodes.find((n) => n.id === nodeId);
  if (!node) return;
  if (node.payload?.locked) {
    showToast("Elemento bloqueado: desbloqueie para apagar", "error");
    return;
  }

  const terminalId = node.payload?.terminalId;

  // 1. Remove da memória local imediatamente para atualização instantânea da UI
  state.nodes = state.nodes.filter((n) => n.id !== nodeId);
  state.agents = state.agents.filter((a) => a.nodeId !== nodeId);
  state.connections = state.connections.filter((c) => c.from !== nodeId && c.to !== nodeId);
  if (state.selectedNodeId === nodeId) state.selectedNodeId = null;

  // 2. Se houver processo de terminal ConPTY, encerra com segurança
  if (terminalId) {
    try {
      expectExit(terminalId); await call("terminal.kill", { workspaceId: state.activeId, terminalId });
    } catch {
      // Já encerrado ou NOT_FOUND: seguro ignorar
    }
    state.terminals = state.terminals.filter((t) => t.id !== terminalId);
    state.terminalOutputs.delete(terminalId);
    if (state.xtermMap && state.xtermMap.has(terminalId)) {
      try { state.xtermMap.get(terminalId).term.dispose(); } catch {}
      state.xtermMap.delete(terminalId);
    }
    if (state.activeTerminalId === terminalId) {
      state.activeTerminalId = state.terminals[0]?.id || null;
    }
  }

  // 3. Deleta o nó do banco de dados SQLite
  try {
    await call("node.delete", { workspaceId: state.activeId, nodeId });
    setStatus("nó removido", "saved");
  } catch (err) {
    if (err.code !== "NOT_FOUND") {
      setStatus(`erro ao excluir nó (${err.code ?? "?"})`, "error");
    }
  }

  // 4. Re-renderiza nós e conexões sincronizados
  renderTerminals();
  renderNodes();
  renderConnections();
}

async function killTerminal(terminalId) {
  if (!state.activeId || !terminalId) return;
  try {
    expectExit(terminalId); await call("terminal.kill", { workspaceId: state.activeId, terminalId });
  } catch (err) {
    if (err.code !== "NOT_FOUND") {
      setStatus(`erro ao encerrar terminal (${err.code ?? "?"})`, "error");
    }
  }
  state.terminals = state.terminals.filter((t) => t.id !== terminalId);
  state.terminalOutputs.delete(terminalId);
  if (state.activeTerminalId === terminalId) {
    state.activeTerminalId = state.terminals[0]?.id || null;
  }
  renderTerminals();
}

async function killActiveTerminal() {
  if (!state.activeTerminalId) return;
  const termId = state.activeTerminalId;
  const node = state.nodes.find((n) => n.payload?.terminalId === termId);
  if (node) {
    await deleteNodeAndTerminal(node.id);
  } else {
    await killTerminal(termId);
  }
}

// ----------------------------------------------------
// Terminal Raw Keyboard Streaming & Quick Permissions
//
// ----------------------------------------------------
function attachRawKeyboardToTerminal(screenEl, termId, cardEl, inputEl, badgeEl) {
  if (!screenEl || !termId) return;

  screenEl.tabIndex = 0;
  screenEl.setAttribute("role", "textbox");
  screenEl.setAttribute("aria-label", "Tela do terminal");

  // Ao clicar na tela do terminal, foca diretamente nela para modo de digitação imediata
  screenEl.addEventListener("click", (e) => {
    if (window.getSelection()?.toString().length > 0) return;
    screenEl.focus();
  });

  screenEl.addEventListener("focus", () => {
    if (cardEl) cardEl.classList.add("terminal-raw-focused");
    screenEl.classList.add("active-raw-focus");
    state.activeTerminalId = termId;
    if (els.terminalSelect) els.terminalSelect.value = termId;
    if (badgeEl) {
      badgeEl.classList.add("active");
      badgeEl.innerHTML = `<span class="pulse-kbd-dot"></span> <span>⌨️ Teclado Ativo</span>`;
    }
  });

  screenEl.addEventListener("blur", () => {
    if (cardEl) cardEl.classList.remove("terminal-raw-focused");
    screenEl.classList.remove("active-raw-focus");
    if (badgeEl) {
      badgeEl.classList.remove("active");
      badgeEl.innerHTML = `<span>⌨️ Clique p/ digitar</span>`;
    }
  });

  // Stream direto de eventos de teclado (Raw Keystrokes) para o PTY ConPTY
  screenEl.addEventListener("keydown", async (e) => {
    // 1. Modificadores Ctrl / Meta
    if (e.ctrlKey || e.metaKey) {
      const k = e.key.toLowerCase();
      if (k === "c") {
        e.preventDefault();
        await call("terminal.write", { workspaceId: state.activeId, terminalId: termId, data: "\x03" });
        showToast("Ctrl+C enviado ao processo", "warning", 800);
        return;
      }
      if (k === "d") {
        e.preventDefault();
        await call("terminal.write", { workspaceId: state.activeId, terminalId: termId, data: "\x04" });
        return;
      }
      if (k === "z") {
        e.preventDefault();
        await call("terminal.write", { workspaceId: state.activeId, terminalId: termId, data: "\x1a" });
        return;
      }
      if (k === "l") {
        e.preventDefault();
        state.terminalOutputs.set(termId, "");
        screenEl.textContent = "";
        return;
      }
      if (k === "a") {
        e.preventDefault();
        await call("terminal.write", { workspaceId: state.activeId, terminalId: termId, data: "\x01" });
        return;
      }
      if (k === "e") {
        e.preventDefault();
        await call("terminal.write", { workspaceId: state.activeId, terminalId: termId, data: "\x05" });
        return;
      }
      if (k === "v") {
        return;
      }
      return;
    }

    // 2. Teclas de navegação, edição e controle de terminal
    const specialMap = {
      Enter: "\r",
      Backspace: "\x7f",
      Tab: "\t",
      Escape: "\x1b",
      ArrowUp: "\x1b[A",
      ArrowDown: "\x1b[B",
      ArrowRight: "\x1b[C",
      ArrowLeft: "\x1b[D",
      Home: "\x1b[H",
      End: "\x1b[F",
      PageUp: "\x1b[5~",
      PageDown: "\x1b[6~",
      Delete: "\x1b[3~",
    };

    if (specialMap[e.key]) {
      e.preventDefault();
      try {
        await call("terminal.write", {
          workspaceId: state.activeId,
          terminalId: termId,
          data: specialMap[e.key],
        });
      } catch (err) {}
      return;
    }

    // 3. Teclas de caractere simples (y, n, a, d, letras, números, símbolos, espaço)
    if (e.key.length === 1 && !e.altKey) {
      e.preventDefault();
      try {
        await call("terminal.write", {
          workspaceId: state.activeId,
          terminalId: termId,
          data: e.key,
        });
      } catch (err) {}
    }
  });

  // Colar texto no terminal via Ctrl+V ou menu
  screenEl.addEventListener("paste", async (e) => {
    e.preventDefault();
    const text = e.clipboardData?.getData("text");
    if (text) {
      try {
        await call("terminal.write", {
          workspaceId: state.activeId,
          terminalId: termId,
          data: text,
        });
      } catch {}
    }
  });
}

function createQuickPermsBar(termId, screenEl) {
  const bar = document.createElement("div");
  bar.className = "terminal-quick-perms-bar";

  const label = document.createElement("span");
  label.className = "perm-bar-label";
  label.textContent = "Respostas:";
  bar.append(label);

  const makeBtn = (txt, val, cls, title) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `perm-btn ${cls}`;
    btn.textContent = txt;
    btn.title = title;
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      if (!termId) return;
      try {
        await call("terminal.write", {
          workspaceId: state.activeId,
          terminalId: termId,
          data: val,
        });
        showToast(`Enviado: ${txt}`, "info", 900);
        screenEl.focus();
      } catch (err) {
        showToast(`Erro ao enviar: ${err.message}`, "error");
      }
    });
    return btn;
  };

  bar.append(makeBtn("✓ Sim (y)", "y\r", "yes", "Aceitar permissão ou confirmar comando (y + Enter)"));
  bar.append(makeBtn("✕ Não (n)", "n\r", "no", "Recusar ou negar permissão (n + Enter)"));
  bar.append(makeBtn("⚡ Sempre (a)", "a\r", "all", "Sempre aceitar (all / always)"));
  bar.append(makeBtn("↵ Enter", "\r", "", "Enviar quebra de linha / prosseguir (Enter)"));
  bar.append(makeBtn("🛑 Ctrl+C", "\x03", "danger", "Interromper comando em execução"));

  const kbdBadge = document.createElement("div");
  kbdBadge.className = "perm-kbd-badge";
  kbdBadge.title = "Clique para focar no terminal e usar o teclado diretamente";
  kbdBadge.innerHTML = `<span>⌨️ Clique p/ digitar</span>`;
  kbdBadge.addEventListener("click", (e) => {
    e.stopPropagation();
    screenEl.focus();
  });
  bar.append(kbdBadge);

  return { bar, kbdBadge };
}


// ----------------------------------------------------
// Rich Nodes (Cards, Dragging, Resizing, Terminals, Connections)
// ----------------------------------------------------

// ----------------------------------------------------
// Coordinator Recruitment & Freeform Text Node Support
// ----------------------------------------------------
async function recruitFromCoordinator(coordinatorNode) {
  if (!state.activeId) return;
  const recruits = state.nodes.filter((n) => n.payload?.recruitedBy === coordinatorNode.id);
  const count = recruits.length;
  const spacing = 320;
  const x = coordinatorNode.x + (count * spacing);
  const y = coordinatorNode.y + coordinatorNode.h + 80;
  const w = 580;
  const h = 380;

  try {
    const term = await call("terminal.create", { workspaceId: state.activeId, shell: "powershell" });
    state.terminals.push(term);
    state.activeTerminalId = term.id;
    state.terminalOutputs.set(term.id, "");

    const recruitNode = await call("node.add", {
      workspaceId: state.activeId,
      kind: "terminal",
      x,
      y,
      w,
      h,
      payload: {
        terminalId: term.id,
        shell: "powershell",
        name: `Recruit #${count + 1} (Coder)`,
        role: "engineer",
        recruitedBy: coordinatorNode.id,
      },
    });

    state.nodes.push(recruitNode);

    // Conectar automaticamente o Coordenador ao Recruit (comunicação inter-agente)
    await connectNodes(coordinatorNode.id, recruitNode.id);

    renderNodes();
    showToast(`👑 Recruit #${count + 1} criado e conectado ao coordenador!`, "success", 3000);
  } catch (err) {
    showToast(`Erro ao recrutar: ${err.message || err}`, "error");
  }
}

async function addTextNode(customX = null, customY = null) {
  if (!state.activeId) return;
  const { x, y, zoom } = state.camera;
  const w = 240;
  const h = 100;
  const offset = (state.nodes.length % 4) * 260;
  const cx = customX !== null ? Math.round(customX) : Math.round(x + els.viewport.clientWidth / 2 / zoom - w / 2) + offset - 120;
  const cy = customY !== null ? Math.round(customY) : Math.round(y + els.viewport.clientHeight / 2 / zoom - h / 2);

  try {
    const node = await call("node.add", {
      workspaceId: state.activeId,
      kind: "text",
      x: cx,
      y: cy,
      w,
      h,
      payload: { text: "Texto Livre / Seção" },
    });
    state.nodes = [...state.nodes, node];
    renderNodes();
    setStatus("nó de texto criado", "saved");
  } catch (error) {
    setStatus(`erro (${error.code})`, "error");
  }
}


function toggleConnectMode() {
  const isNowActive = document.body.classList.toggle("connection-mode");
  const btn = document.getElementById("toolbar-connect-mode");
  if (btn) btn.classList.toggle("connection-active", isNowActive);

  if (isNowActive) {
    if (state.selectedNodeId) {
      state.connectingSourceId = state.selectedNodeId;
      const anchor = document.querySelector(`.canvas-card[data-id="${state.selectedNodeId}"] .node-anchor-out`);
      anchor?.classList.add("connecting-source");
      setStatus("Clique no nó de destino para conectar (Esc para cancelar)", "saving");
    } else {
      setStatus("Modo Conexão: clique no nó de origem e depois no destino (Esc para cancelar)", "saving");
    }
  } else {
    state.connectingSourceId = null;
    for (const a of document.querySelectorAll(".node-anchor")) a.classList.remove("connecting-source");
    for (const c of document.querySelectorAll(".canvas-card")) c.classList.remove("can-connect-target");
    setStatus("Modo Conexão cancelado", "saved");
  }
}

// Conexões do nó selecionado: contagem no selo, lista clicável e destaque de fios e nós ligados.
const ctxLinksPopover = document.getElementById("node-links-popover");

function linksOf(nodeId) {
  const nodeById = new Map(state.nodes.map((n) => [n.id, n]));
  const out = [];
  for (const c of state.connections) {
    const otherId = c.from === nodeId ? c.to : c.to === nodeId ? c.from : null;
    const other = otherId ? nodeById.get(otherId) : null;
    if (other) out.push({ conn: c, node: other, outgoing: c.from === nodeId });
  }
  return out;
}

const nodeLabel = (n) => n.payload?.name || n.payload?.title || String(n.payload?.text ?? "").split("\n")[0].trim().slice(0, 40) || n.kind;

/** Highlights the selected node's wires and the nodes at their other ends. */
function markLinkedWires() {
  const links = state.selectedNodeId ? linksOf(state.selectedNodeId) : [];
  const wireIds = new Set(links.map((l) => l.conn.id));
  const peerIds = new Set(links.map((l) => l.node.id));
  for (const path of document.querySelectorAll(".connection-line")) path.classList.toggle("linked", wireIds.has(path.dataset.connId));
  for (const card of document.querySelectorAll(".canvas-card")) card.classList.toggle("linked-peer", peerIds.has(card.dataset.id));
  document.body.classList.toggle("has-link-focus", wireIds.size > 0);
}

/**
 * Estado que o usuário vê: o que o processo faz AGORA. Estados explícitos (aguardando, concluído, falha) valem;
 * o resto vem da atividade real do terminal: saiu => concluído/falha, escreveu há pouco => trabalhando, senão ocioso.
 */
function liveAgentState(explicit, terminalId) {
  if (explicit === "waiting_review" || explicit === "waiting_input" || explicit === "failed" || explicit === "completed") return explicit;
  const term = state.terminals.find((t) => t.id === terminalId);
  if (term && term.state !== "running") return (term.exitCode ?? 0) === 0 ? "completed" : "failed";
  return Date.now() - (lastTerminalOutput.get(terminalId) ?? 0) < ACTIVE_WINDOW_MS ? "running" : "idle";
}

function paintAgentPill(pill, stateMap) {
  const next = liveAgentState(pill.dataset.agentState, pill.dataset.terminalId);
  const info = stateMap[next] || { cls: next, label: next };
  const cls = `terminal-status-pill ${info.cls}`;
  if (pill.className !== cls) pill.className = cls;
  if (pill.textContent !== info.label) pill.textContent = info.label;
}

const AGENT_STATE_LABELS = {
  running: { cls: "running", label: "trabalhando" },
  waiting_review: { cls: "waiting_review", label: "revisão" },
  waiting_input: { cls: "waiting_input", label: "aguardando resposta" },
  idle: { cls: "idle", label: "ocioso" },
  completed: { cls: "completed", label: "concluído" },
  failed: { cls: "failed", label: "falha" },
};
setInterval(() => {
  for (const pill of document.querySelectorAll(".terminal-status-pill[data-agent-state]")) paintAgentPill(pill, AGENT_STATE_LABELS);
}, 700);

function updateLinksBadge() {
  if (!ctxGitBadge) return;
  const count = state.selectedNodeId ? linksOf(state.selectedNodeId).length : 0;
  ctxGitBadge.textContent = String(count);
  ctxGitBadge.hidden = count === 0;
}

function closeLinksPopover() {
  if (ctxLinksPopover) ctxLinksPopover.hidden = true;
}

function toggleLinksPopover() {
  if (!ctxLinksPopover || !state.selectedNodeId) return;
  if (!ctxLinksPopover.hidden) return closeLinksPopover();
  const links = linksOf(state.selectedNodeId);
  ctxLinksPopover.replaceChildren();
  const title = document.createElement("div");
  title.className = "links-title";
  title.textContent = links.length === 0 ? "Sem conexões. Use Conectar (L) para ligar a outro nó." : `Conectado a ${links.length} nó(s)`;
  ctxLinksPopover.append(title);
  for (const l of links) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "links-row";
    row.dataset.nodeId = l.node.id;
    const kind = document.createElement("span");
    kind.className = "links-kind";
    kind.textContent = l.conn.kind;
    const name = document.createElement("span");
    name.className = "links-name";
    name.textContent = `${l.outgoing ? "→" : "←"} ${nodeLabel(l.node)} (${l.node.kind})`;
    row.append(name, kind);
    row.addEventListener("click", () => {
      closeLinksPopover();
      state.selectedNodeId = l.node.id;
      for (const el of document.querySelectorAll(".canvas-card")) el.classList.toggle("selected", el.dataset.id === l.node.id);
      revealNode(l.node);
      updateNodeContextBar();
    });
    ctxLinksPopover.append(row);
  }
  ctxLinksPopover.hidden = false;
}

// ====================================================
// Barra contextual do nó selecionado (terminal/agente)
// ====================================================
const ctxBar = document.getElementById("node-context-bar");
const ctxGitBadge = document.getElementById("node-context-git-badge");

function selectedTerminalNode() {
  const node = state.nodes.find((n) => n.id === state.selectedNodeId);
  return node && (node.kind === "terminal" || node.kind === "agent") ? node : null;
}

function updateNodeContextBar() {
  if (!ctxBar) return;
  ctxBar.hidden = !selectedTerminalNode();
  closeLinksPopover();
  updateLinksBadge();
  markLinkedWires();
}

function startInlineRename(nodeId) {
  const title = document.querySelector(`.canvas-card[data-id="${nodeId}"] .node-title`);
  if (!title) return;
  const original = title.textContent;
  title.contentEditable = "true";
  title.focus();
  document.getSelection()?.selectAllChildren(title);
  const finish = async (commit) => {
    title.removeEventListener("keydown", onKey);
    title.removeEventListener("blur", onBlur);
    title.contentEditable = "false";
    const next = title.textContent.trim().slice(0, 80);
    if (!commit || !next || next === original || next.includes("@")) {
      title.textContent = original;
      return;
    }
    const node = state.nodes.find((n) => n.id === nodeId);
    if (!node) return;
    try {
      captureSnapshot("renomear nó");
      const payload = { ...(node.payload || {}), name: next };
      const updated = await call("node.update", { workspaceId: state.activeId, nodeId, patch: { payload } });
      Object.assign(node, updated);
      const agent = state.agents.find((a) => a.nodeId === nodeId);
      if (agent) await call("agent.update", { workspaceId: state.activeId, agentId: agent.id, name: next }).catch(() => {});
      renderNodes();
    } catch {
      title.textContent = original;
      showToast("Não foi possível renomear", "error");
    }
  };
  const onKey = (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void finish(true);
    } else if (e.key === "Escape") {
      e.preventDefault();
      void finish(false);
    }
    e.stopPropagation();
  };
  const onBlur = () => void finish(true);
  title.addEventListener("keydown", onKey);
  title.addEventListener("blur", onBlur);
}

/** Encerra o processo mas mantém o nó (e suas conexões); "Recarregar" abre um terminal novo. */
async function unloadTerminalNode(node) {
  const oldId = node.payload?.terminalId;
  captureSnapshot("descarregar terminal");
  if (oldId) expectExit(oldId); await call("terminal.kill", { workspaceId: state.activeId, terminalId: oldId }).catch(() => {});
  if (oldId) {
    state.terminals = state.terminals.filter((t) => t.id !== oldId);
    state.terminalOutputs.delete(oldId);
    state.xtermMap?.get(oldId)?.term?.dispose?.();
    state.xtermMap?.delete(oldId);
  }
  const payload = { ...(node.payload || {}), unloaded: true };
  delete payload.terminalId;
  const updated = await call("node.update", { workspaceId: state.activeId, nodeId: node.id, patch: { payload } });
  Object.assign(node, updated);
  renderNodes();
  showToast("Terminal descarregado", "success");
}

async function restartTerminalNode(node, opts = {}) {
  const oldId = node.payload?.terminalId;
  const shell = normalizeShell(node.payload?.shell);
  const distro = shell === "wsl" && WSL_DISTRO_RE.test(node.payload?.distro ?? "") ? node.payload.distro : undefined;
  const command = opts.command ?? node.payload?.command;
  if (!opts.silent) captureSnapshot("reinício de terminal");
  if (oldId) expectExit(oldId); await call("terminal.kill", { workspaceId: state.activeId, terminalId: oldId }).catch(() => {});
  const term = await call("terminal.create", { workspaceId: state.activeId, shell, ...(distro ? { distro } : {}), ...(command ? { command } : {}), ...(node.payload?.cwd ? { cwd: node.payload.cwd } : {}) });
  state.terminalOutputs.delete(oldId);
  state.xtermMap?.get(oldId)?.term?.dispose?.();
  state.xtermMap?.delete(oldId);
  const payload = { ...(node.payload || {}), terminalId: term.id };
  delete payload.unloaded;
  const updated = await call("node.update", { workspaceId: state.activeId, nodeId: node.id, patch: { payload } });
  Object.assign(node, updated);
  if (opts.silent) return;
  await reloadCanvasData();
  showToast(`Terminal reiniciado${command ? ` (${command})` : ""}`, "success");
}

// ----------------------------------------------------
// Restaurar as sessões dos agentes ao abrir o app
// ----------------------------------------------------
const restoredWorkspaces = new Set();
const RESUME_FLAG = /(^|\s)(-c|--continue|-r|--resume|--conversation)(\s|$)/;

/**
 * Comando que retoma a última conversa da CLI (flags conferidas com `--help`): Claude Code e Antigravity `--continue`,
 * Codex `resume --last`. CLI desconhecida: o mesmo comando, sessão nova (melhor que um agente morto).
 */
function resumeCommandFor(command) {
  const cmd = (command || "").trim();
  if (!cmd) return "";
  const [exe, ...rest] = cmd.split(/\s+/);
  const base = exe.replace(/^.*[\\/]/, "").replace(/\.(exe|cmd|bat)$/i, "").toLowerCase();
  const args = rest.join(" ");
  if (base === "claude" || base === "agy" || base === "antigravity") return RESUME_FLAG.test(args) ? cmd : `${cmd} --continue`;
  if (base === "codex") return /(^|\s)resume(\s|$)/.test(args) ? cmd : `${exe} resume --last`;
  return cmd;
}

/** Reabre os agentes do projeto cujo processo não está rodando (app reaberto), uma vez por projeto e por execução. */
async function restoreAgentSessions(workspaceId) {
  if (!settings.restoreAgentSessions || restoredWorkspaces.has(workspaceId)) return;
  restoredWorkspaces.add(workspaceId);
  const running = new Set(state.terminals.filter((t) => t.state === "running").map((t) => t.id));
  const targets = state.nodes.filter((n) => n.kind === "agent" && n.payload?.command && !n.payload?.unloaded && !running.has(n.payload?.terminalId));
  let restored = 0;
  for (const node of targets) {
    if (state.activeId !== workspaceId) return; // trocou de projeto no meio: o restante fica para a próxima vez
    try {
      await restartTerminalNode(node, { command: resumeCommandFor(node.payload.command), silent: true });
      restored++;
    } catch {
      // um agente que não abre não impede os outros
    }
  }
  if (restored > 0) {
    await reloadCanvasData();
    showToast(restored === 1 ? "1 agente retomado" : `${restored} agentes retomados`, "success");
  }
}

ctxBar?.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-node-action]");
  const node = selectedTerminalNode();
  if (!btn || !node) return;
  const action = btn.dataset.nodeAction;
  try {
    if (action === "rename") {
      startInlineRename(node.id);
    } else if (action === "connect") {
      state.connectingSourceId = node.id;
      document.querySelector(`.canvas-card[data-id="${node.id}"] .node-anchor-out`)?.classList.add("connecting-source");
      setStatus("Clique em outro nó para conectar", "saving");
    } else if (action === "fold") {
      document.querySelector(`.canvas-card[data-id="${node.id}"]`)?.classList.toggle("folded");
    } else if (action === "links") {
      toggleLinksPopover();
    } else if (action === "restart") {
      btn.classList.add("is-busy");
      try {
        await restartTerminalNode(node);
      } finally {
        btn.classList.remove("is-busy");
      }
    } else if (action === "delete") {
      captureSnapshot("exclusão de nó");
      await deleteNodeAndTerminal(node.id);
      updateNodeContextBar();
    }
  } catch (error) {
    showToast(`Ação falhou: ${error.message ?? error}`, "error");
  }
});

// Clicar em área vazia do canvas desmarca o nó (a barra contextual some).
els.viewport?.addEventListener("mousedown", (e) => {
  if (e.target !== els.viewport && e.target !== els.world && e.target.id !== "nodes-container") return;
  if (!state.selectedNodeId) return;
  state.selectedNodeId = null;
  for (const el of document.querySelectorAll(".canvas-card.selected")) el.classList.remove("selected");
  updateNodeContextBar();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "F2" && selectedTerminalNode()) {
    e.preventDefault();
    startInlineRename(state.selectedNodeId);
  }
});

function chatFontFamily(payload) {
  const f = payload?.chatFont;
  return !f || f === "system" ? "system-ui, -apple-system, Segoe UI, sans-serif" : `"${String(f).replace(/["\\]/g, "")}", system-ui, sans-serif`;
}

function chatFontSize(payload) {
  const n = Number(payload?.chatFontSize);
  return Number.isFinite(n) ? Math.min(28, Math.max(9, Math.round(n))) : 13;
}

function ntUpdateChatPreview() {
  const el = ntEl("chat-preview");
  if (!el) return;
  el.style.fontFamily = chatFontFamily({ chatFont: ntEl("chat-font").value });
  el.style.fontSize = chatFontSize({ chatFontSize: ntEl("chat-size").value }) + "px";
}

const chatTimers = new Map();
function clearChatTimers() {
  for (const t of chatTimers.values()) clearInterval(t);
  chatTimers.clear();
}

// Limpeza da resposta do agente no chat: renderer/reply-clean.js (importado no topo). O recuo das linhas é mantido.
const cleanAgentReply = (raw, prompt) => cleanAgentReplyImpl(raw, prompt);
window.__cleanAgentReply = cleanAgentReply;

const CHAT_HISTORY_MAX = 60;
const CHAT_TEXT_MAX = 8000;

/**
 * Visão de conversa.
 * - Agente (tem entidade `agent`): balões. A mensagem vai por `agent.ask` (entrega ao terminal e espera a resposta
 *   assentar); o histórico fica em `payload.chatHistory`. "Tela" mostra o terminal ao vivo.
 * - Terminal comum: transcrição ao vivo da tela (terminal.screen) + caixa de mensagem.
 */
function buildChatPane(node, termId) {
  const agent = state.agents.find((a) => a.nodeId === node.id);
  const pane = document.createElement("div");
  pane.className = "node-chat" + (agent ? " chat-structured" : "");
  const font = chatFontFamily(node.payload);
  const size = chatFontSize(node.payload) + "px";

  const messages = document.createElement("div");
  messages.className = "chat-messages";
  messages.style.fontFamily = font;
  messages.style.fontSize = size;

  const transcript = document.createElement("pre");
  transcript.className = "chat-transcript";
  transcript.style.fontFamily = font;
  transcript.style.fontSize = size;

  const form = document.createElement("form");
  form.className = "chat-form";
  const input = document.createElement("textarea");
  input.className = "chat-input";
  input.rows = 2;
  input.placeholder = "Escreva uma mensagem… (Enter envia, Shift+Enter quebra a linha)";
  input.style.fontFamily = font;
  input.style.fontSize = size;
  const send = document.createElement("button");
  send.type = "submit";
  send.className = "chat-send";
  send.textContent = "Enviar";
  form.append(input, send);

  const refreshScreen = async () => {
    if (!termId || !document.body.contains(pane)) return;
    try {
      const { lines } = await call("terminal.screen", { workspaceId: state.activeId, terminalId: termId });
      const text = lines.join(String.fromCharCode(10)).replace(/\s+$/, "");
      if (transcript.textContent !== text) {
        const atBottom = transcript.scrollTop + transcript.clientHeight >= transcript.scrollHeight - 8;
        transcript.textContent = text;
        if (atBottom) transcript.scrollTop = transcript.scrollHeight;
      }
    } catch {
      // terminal já encerrado: mantém a última transcrição
    }
  };

  const startScreenPolling = () => {
    void refreshScreen();
    if (termId && !chatTimers.has(node.id)) chatTimers.set(node.id, setInterval(refreshScreen, 1200));
  };
  const stopScreenPolling = () => {
    clearInterval(chatTimers.get(node.id));
    chatTimers.delete(node.id);
  };

  if (!agent) {
    // terminal comum: só a transcrição
    pane.append(transcript, form);
    startScreenPolling();
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const text = input.value.replace(/\s+$/, "");
      if (!text || !termId) return;
      input.value = "";
      try {
        await call("terminal.write", { workspaceId: state.activeId, terminalId: termId, data: text });
        // agentes TUI tratam "texto+Enter" juntos como colagem: o Enter vai separado
        setTimeout(() => call("terminal.write", { workspaceId: state.activeId, terminalId: termId, data: "\r" }).then(refreshScreen).catch(() => {}), 300);
      } catch (err) {
        setStatus(`erro ao enviar (${err.code ?? "?"})`, "error");
      }
    });
  } else {
    const head = document.createElement("div");
    head.className = "chat-head";
    const who = document.createElement("span");
    who.textContent = node.payload?.roleName ? `${agent.name} · ${node.payload.roleName}` : agent.name;
    const chatChip = makeLangChip(agent.name, node.payload?.model ?? agent.model);
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "chat-screen-btn";
    toggle.textContent = "Tela";
    toggle.title = "Mostrar o terminal ao vivo";
    head.append(who, ...(chatChip ? [chatChip] : []), toggle);
    transcript.hidden = true;
    pane.append(head, messages, transcript, form);

    const history = Array.isArray(node.payload?.chatHistory) ? node.payload.chatHistory.slice(-CHAT_HISTORY_MAX) : [];
    const bubble = (m) => {
      const el = document.createElement("div");
      el.className = `chat-bubble chat-${m.r}`;
      el.textContent = m.t;
      if (m.ts) {
        el.dataset.ts = String(m.ts);
        el.title = formatDateTime(uiTag(), m.ts); // dica com a data e a hora no formato da região
      }
      messages.appendChild(el);
      messages.scrollTop = messages.scrollHeight;
      return el;
    };
    if (history.length === 0) {
      const hint = document.createElement("div");
      hint.className = "chat-empty";
      hint.textContent = "Envie uma mensagem para conversar com este agente.";
      messages.appendChild(hint);
    }
    for (const m of history) bubble(m);

    const persist = async (entries) => {
      const next = [...(Array.isArray(node.payload?.chatHistory) ? node.payload.chatHistory : []), ...entries].slice(-CHAT_HISTORY_MAX);
      const payload = { ...(node.payload || {}), chatHistory: next };
      try {
        const updated = await call("node.update", { workspaceId: state.activeId, nodeId: node.id, patch: { payload } });
        Object.assign(node, updated);
      } catch {
        node.payload = payload;
      }
    };

    toggle.addEventListener("click", () => {
      transcript.hidden = !transcript.hidden;
      messages.hidden = !transcript.hidden;
      toggle.textContent = transcript.hidden ? "Tela" : "Conversa";
      if (transcript.hidden) stopScreenPolling();
      else startScreenPolling();
    });

    let busy = false;
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const text = input.value.replace(/\s+$/, "").slice(0, CHAT_TEXT_MAX);
      if (!text || busy) return;
      busy = true;
      send.disabled = true;
      input.value = "";
      messages.querySelector(".chat-empty")?.remove();
      const mine = { r: "user", t: text, ts: Date.now() };
      const mineEl = bubble(mine);
      const waiting = bubble({ r: "agent", t: "…" });
      waiting.classList.add("chat-waiting");
      await persist([mine]);
      try {
        const res = await call("agent.ask", { workspaceId: state.activeId, target: agent.id, prompt: text });
        waiting.classList.remove("chat-waiting");
        const answer = cleanAgentReply(res.reply, text).slice(0, CHAT_TEXT_MAX);
        if (res.status === "completed") {
          waiting.textContent = answer;
          waiting.dataset.ts = String(Date.now());
          waiting.title = formatDateTime(uiTag(), Date.now());
          // showOriginal: quando o Language Engine mexeu no que foi enviado/recebido, dá para consultar a outra versão
          // Falha do tradutor: o texto segue no idioma original e o chat avisa, sem bloquear nada. O daemon só devolve `language`
          // quando o motor está ligado (e a leitura das configurações no renderer pode estar atrasada, por isso não depende dela).
          if (res.language) {
            const note = (bubbleEl, key) => {
              const el = document.createElement("span");
              el.className = "chat-lang-note";
              el.textContent = tr(key);
              bubbleEl.append(el);
            };
            if (!res.language.promptTranslated && res.language.fallbackReason) {
              note(mineEl, res.language.fallbackReason === "no-provider" ? "tradutor indisponível: enviado no idioma original" : "tradução recusada pela verificação: enviado no idioma original");
            } else if (res.language.promptTranslated && !res.language.replyTranslated) {
              note(waiting, "resposta mostrada no idioma do agente (sem tradução)");
            }
          }
          if (langCfg?.showOriginal && res.language) {
            if (res.language.replyTranslated && res.language.replyOriginal) {
              addOriginalToggle(waiting, {
                labelA: "ver original", labelB: "ver tradução",
                textA: answer, textB: cleanAgentReply(res.language.replyOriginal, res.language.sentToAgent).slice(0, CHAT_TEXT_MAX),
              });
            }
            if (res.language.promptTranslated && res.language.sentToAgent) {
              addOriginalToggle(mineEl, { labelA: "ver o que foi enviado ao agente", labelB: "ver o que eu escrevi", textA: text, textB: res.language.sentToAgent });
            }
          }
          await persist([{ r: "agent", t: answer, ts: Date.now() }]);
        } else {
          waiting.classList.add("chat-system");
          waiting.textContent = answer || "O agente ainda não respondeu.";
          await persist([{ r: "system", t: waiting.textContent, ts: Date.now() }]);
        }
      } catch (err) {
        waiting.classList.remove("chat-waiting");
        waiting.classList.add("chat-system");
        waiting.textContent = `Não foi possível enviar (${err.code ?? "erro"}).`;
      } finally {
        busy = false;
        send.disabled = false;
        messages.scrollTop = messages.scrollHeight;
      }
    });
  }

  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      form.requestSubmit();
    }
    e.stopPropagation();
  });
  return pane;
}

const XTERM_LIGHT_THEME = {
  background: "#ffffff",
  foreground: "#1f2328",
  cursor: "#0969da",
  cursorAccent: "#ffffff",
  selectionBackground: "rgba(9, 105, 218, 0.25)",
  selectionForeground: "#1f2328",
  white: "#6e7781",
  brightWhite: "#1f2328",
  yellow: "#9a6700",
  brightYellow: "#7d4e00",
  cyan: "#1b7c83",
  brightCyan: "#1b7c83",
  green: "#1a7f37",
  brightGreen: "#116329",
};

function hexOr(value, fallback) {
  return /^#[0-9a-fA-F]{6}$/.test(value || "") ? value : fallback;
}

/** Sobrescritas do tema do xterm para um nó (claro/escuro/sistema/personalizado). */
function xtermThemeFor(payload) {
  const theme = payload?.theme;
  if (theme === "custom") {
    const bg = hexOr(payload?.themeCustom?.bg, "#101418");
    const fg = hexOr(payload?.themeCustom?.fg, "#e6edf3");
    return { background: bg, foreground: fg, cursor: fg, cursorAccent: bg };
  }
  return terminalThemeIsLight(theme) ? XTERM_LIGHT_THEME : {};
}

/** "system" segue o esquema de cores do app (escuro, exceto Catppuccin Latte); sem escolha = escuro (como era). */
function terminalThemeIsLight(theme) {
  if (theme === "light") return true;
  if (theme === "system") return document.documentElement.getAttribute("data-theme") === "light";
  return false;
}

function updateNodeCount() {
  if (els.nodeCount) els.nodeCount.textContent = tr("{n} nó(s)", { n: state.nodes.length });
}

/** Terminais abertos = nós de terminal/agente cujo processo ainda está rodando. */
function updateTerminalCount() {
  if (!els.terminalCount) return;
  const running = new Set(state.terminals.filter((t) => t.state === "running").map((t) => t.id));
  const open = state.nodes.filter((n) => (n.kind === "terminal" || n.kind === "agent") && running.has(n.payload?.terminalId)).length;
  els.terminalCount.textContent = open === 1 ? tr("1 terminal aberto") : tr("{n} terminais abertos", { n: open });
  if (state.activeId) setWorkspaceTerminalCount(state.activeId, open);
}

/** Número de terminais abertos por projeto, mostrado ao lado do nome na barra lateral. */
function setWorkspaceTerminalCount(workspaceId, count) {
  state.wsTerminalCounts.set(workspaceId, count);
  const li = els.list.querySelector(`.workspace-item[data-id="${workspaceId}"]`);
  if (li) paintWorkspaceBadge(li, count);
}

/** Ícone de terminal (`>_`) do selo; SVG por DOM porque a CSP não aceita HTML com style inline. */
function terminalIconSvg() {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("class", "ws-badge-icon");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "12");
  svg.setAttribute("height", "12");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2.5");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const chevron = document.createElementNS(ns, "polyline");
  chevron.setAttribute("points", "4 17 10 11 4 5");
  const line = document.createElementNS(ns, "line");
  line.setAttribute("x1", "12");
  line.setAttribute("y1", "19");
  line.setAttribute("x2", "20");
  line.setAttribute("y2", "19");
  svg.append(chevron, line);
  return svg;
}

function paintWorkspaceBadge(li, count) {
  let badge = li.querySelector(".ws-badge");
  if (!count) {
    badge?.remove();
    return;
  }
  if (!badge) {
    badge = document.createElement("span");
    badge.className = "ws-badge";
    badge.append(terminalIconSvg(), document.createElement("span"));
    badge.lastChild.className = "ws-badge-n";
    li.querySelector(".ws-actions")?.before(badge);
  }
  badge.querySelector(".ws-badge-n").textContent = String(count);
  badge.setAttribute("data-no-i18n", ""); // o título é escrito aqui, já no idioma atual
  badge.title = count === 1 ? tr("1 terminal aberto") : tr("{n} terminais abertos", { n: count });
}

/** Os outros projetos não têm estado local: pergunta ao daemon quantos terminais rodando cada um tem. */
async function refreshWorkspaceTerminalCounts(onlyId) {
  const targets = state.workspaces.filter((w) => (onlyId ? w.id === onlyId : w.id !== state.activeId));
  await Promise.all(
    targets.map(async (w) => {
      try {
        const list = await call("terminal.list", { workspaceId: w.id });
        setWorkspaceTerminalCount(w.id, list.filter((t) => t.state === "running").length);
      } catch {
        // projeto removido no meio da consulta: sem número
      }
    }),
  );
}

/** Marca do agente a partir do comando/modelo: glifo e cor iguais aos do "Início rápido" do modal. */
function agentBrand(node, agent) {
  const text = `${node.payload?.command || ""} ${agent?.model || node.payload?.model || ""}`.toLowerCase();
  if (/claude|claude-code/.test(text)) return { glyph: "✺", cls: "brand-claude" };
  if (/agy|antigravity/.test(text)) return { glyph: "✦", cls: "brand-agy" };
  if (/codex/.test(text)) return { glyph: "◎", cls: "brand-codex" };
  if (/opencode/.test(text)) return { glyph: "▯", cls: "brand-opencode" };
  return null;
}

function renderNodes() {
  const container = els.nodesContainer || els.world;
  clearChatTimers();
  container.replaceChildren();

  for (const node of state.nodes) {
    const card = document.createElement("article");
    card.className = "node canvas-card";
    card.dataset.id = node.id;
    card.dataset.nodeId = node.id;
    card.dataset.nodeKind = node.kind;
    card.dataset.kind = node.kind;
    if (node.payload?.locked) card.classList.add("locked");
    if (node.payload?.blurred) card.classList.add("blurred");
    if (node.payload?.viewMode === "chat" && (node.kind === "terminal" || node.kind === "agent")) card.classList.add("chat-mode");
    if (node.payload?.unloaded) card.classList.add("unloaded");
    if (typeof node.payload?.color === "string" && /^#[0-9a-fA-F]{6}$/.test(node.payload.color) && (node.kind === "terminal" || node.kind === "agent")) {
      card.style.setProperty("--node-accent", node.payload.color);
      card.classList.add("has-accent");
    }
    card.style.left = `${node.x}px`;
    card.style.top = `${node.y}px`;
    card.style.width = `${node.w}px`;
    card.style.height = `${node.h}px`;

    if (node.id === state.selectedNodeId) card.classList.add("selected");
    if (state.selectedNodeIds.has(node.id)) card.classList.add("multi-selected");
    if (node.payload?.style === "sticky") card.classList.add("sticky-note");
    const isCoordinatorNode = Boolean(
      node.payload?.isManager ||
      (state.agents.find((a) => a.nodeId === node.id)?.role === "leader") ||
      node.payload?.role === "leader"
    );
    if (isCoordinatorNode) card.classList.add("is-coordinator");

    // Anchor In (left port)
    const anchorIn = document.createElement("div");
    anchorIn.className = "node-anchor node-anchor-in";
    anchorIn.title = "Entrada de conexão";
    anchorIn.dataset.nodeId = node.id;
    card.append(anchorIn);

    // Anchor Out (right port)
    const anchorOut = document.createElement("div");
    anchorOut.className = "node-anchor node-anchor-out";
    anchorOut.title = "Clique ou arraste para conectar";
    anchorOut.dataset.nodeId = node.id;
    card.append(anchorOut);
    card.append(anchorOut);

    // Card Header
    const header = document.createElement("div");
    header.className = "node-header";

    // macOS Window Controls (Traffic Lights)
    const trafficLights = document.createElement("div");
    trafficLights.className = "card-traffic-lights";

    const dotClose = document.createElement("button");
    dotClose.type = "button";
    dotClose.className = "traffic-dot close";
    dotClose.title = "Encerrar e apagar nó";
    dotClose.addEventListener("click", async (e) => {
      e.stopPropagation();
      await deleteNodeAndTerminal(node.id);
    });
    trafficLights.append(dotClose);

    const dotMin = document.createElement("button");
    dotMin.type = "button";
    dotMin.className = "traffic-dot minimize";
    dotMin.title = "Recolher nó (dobrar/expandir)";
    dotMin.addEventListener("click", (e) => {
      e.stopPropagation();
      card.classList.toggle("folded");
    });
    trafficLights.append(dotMin);

    const dotMax = document.createElement("button");
    dotMax.type = "button";
    dotMax.className = "traffic-dot maximize";
    dotMax.title = "Focar nó";
    dotMax.addEventListener("click", (e) => {
      e.stopPropagation();
      card.classList.remove("folded");
      const termInput = card.querySelector(".canvas-terminal-input");
      if (termInput) termInput.focus();
    });
    trafficLights.append(dotMax);

    header.append(trafficLights);

    const titleGroup = document.createElement("div");
    titleGroup.className = "node-title-group";

    const agent = state.agents.find((a) => a.nodeId === node.id);
    const termId = node.payload?.terminalId;
    const term = termId ? state.terminals.find((t) => t.id === termId) : null;

    const icon = document.createElement("span");
    icon.className = "node-icon";
    const brand = node.kind === "agent" ? agentBrand(node, agent) : null;
    if (brand) {
      icon.textContent = brand.glyph;
      icon.classList.add(brand.cls);
    } else if (node.kind === "agent") {
      const modelLower = (agent?.model || node.payload?.model || "").toLowerCase();
      if (modelLower.includes("glm")) icon.textContent = "⚡";
      else if (modelLower.includes("gpt") || modelLower.includes("o3")) icon.textContent = "⚡";
      else if (modelLower.includes("opencode")) icon.textContent = "⌘";
      else if (modelLower.includes("gemini")) icon.textContent = "✨";
      else if (modelLower.includes("deepseek")) icon.textContent = "🐋";
      else if (modelLower.includes("antigravity") || modelLower.includes("rea")) icon.textContent = "🌌";
      else icon.textContent = "🤖";
    } else if (node.kind === "terminal") {
      icon.textContent = ">_";
    } else if (node.kind === "file" && node.payload?.type === "portal") {
      icon.textContent = "🌐";
    } else if (node.kind === "file") {
      icon.textContent = "📁";
    } else {
      icon.textContent = "📝";
    }
    if ((node.kind === "terminal" || node.kind === "agent") && typeof node.payload?.icon === "string" && node.payload.icon) {
      icon.textContent = node.payload.icon;
    }
    titleGroup.append(icon);

    const title = document.createElement("span");
    title.className = "node-title";
    if (agent) {
      title.textContent = agent.name;
    } else if (node.kind === "terminal") {
      title.textContent = node.payload?.name || (node.payload?.shell ? `${node.payload.shell.charAt(0).toUpperCase() + node.payload.shell.slice(1)}` : "Terminal");
      if (term) title.title = `Processo ${term.shell} (PID: ${term.pid})`;
    } else if (node.kind === "note") {
      title.textContent = node.payload?.text?.split("\n")[0]?.slice(0, 20) || "Nota";
    } else if (node.kind === "file" && node.payload?.type === "portal") {
      title.textContent = node.payload?.title || portalHost(node.payload?.url) || "Portal";
    } else if (node.kind === "file") {
      title.textContent = node.payload?.title || projectFolderName() || "Arquivos";
    } else {
      title.textContent = node.payload?.title || node.kind;
    }
    titleGroup.append(title);
    if (node.kind === "agent" && agent) {
      const langChip = makeLangChip(agent.name, node.payload?.model ?? agent.model);
      if (langChip) titleGroup.append(langChip);
    }
    if (isCoordinatorNode) {
      const coordinatorBadge = document.createElement("span");
      coordinatorBadge.className = "node-badge coordinator-badge";
      coordinatorBadge.textContent = "👑 Coordenador";
      titleGroup.append(coordinatorBadge);
    }



    if ((node.kind === "terminal" || node.kind === "agent") && node.payload?.shell === "wsl") {
      const wslBadge = document.createElement("span");
      wslBadge.className = "node-badge env-badge";
      wslBadge.textContent = "WSL";
      wslBadge.title = node.payload?.distro ? `WSL · ${node.payload.distro}` : "WSL";
      titleGroup.append(wslBadge);
    }

    if (node.kind === "file" && node.payload?.type !== "portal") {
      const branchBadge = document.createElement("span");
      branchBadge.className = "node-badge git-branch-badge";
      branchBadge.hidden = true; // aparece quando o git.status responder com a branch de verdade
      titleGroup.append(branchBadge);
    }

    if (agent) {
      const badge = document.createElement("span");
      badge.className = "node-badge agent-role-badge";
      // O chip mostra a responsabilidade que o usuário escolheu; sem escolha, sem chip.
      // Chip que repete o nome do nó (ex.: nó "Antigravity" com chip "ANTIGRAVITY") não diz nada: some.
      const same = (a, b) => Boolean(a) && Boolean(b) && String(a).toLowerCase().replace(/[^a-z0-9]/g, "") === String(b).toLowerCase().replace(/[^a-z0-9]/g, "");
      const roleRaw = node.payload?.roleName || (agent.role !== "assistant" ? agent.role : "");
      const roleLabel = same(roleRaw, agent.name) || same(roleRaw, node.payload?.name) ? "" : roleRaw;
      badge.textContent = roleLabel;
      badge.hidden = !roleLabel;
      titleGroup.append(badge);

      if (agent.model) {
        const label = modelLabel(agent.model);
        if (!same(label, agent.name) && !same(label, node.payload?.name) && !same(label, roleLabel)) {
          const modelBadge = document.createElement("span");
          modelBadge.className = "node-badge";
          modelBadge.textContent = label;
          titleGroup.append(modelBadge);
        }
      }

      const stateMap = {
        running: { cls: "running", label: "trabalhando" },
        waiting_review: { cls: "waiting_review", label: "revisão" },
        waiting_input: { cls: "waiting_input", label: "aguardando resposta" },
        idle: { cls: "idle", label: "ocioso" },
        completed: { cls: "completed", label: "concluído" },
        failed: { cls: "failed", label: "falha" },
      };
      const pill = document.createElement("span");
      pill.dataset.terminalId = node.payload?.terminalId ?? "";
      pill.dataset.agentState = agent.state;
      paintAgentPill(pill, stateMap);
      titleGroup.append(pill);
    } else if (node.kind === "terminal" && term) {
      // Process status kept discreet (a subtle dot only when exited)
      if (term.state !== "running") {
        const pill = document.createElement("span");
        pill.className = "terminal-status-pill failed";
        pill.textContent = `exit ${term.exitCode ?? 0}`;
        titleGroup.append(pill);
      }
    }

    header.append(titleGroup);

    // Controls
    const controls = document.createElement("div");
    controls.className = "node-controls";

    if (isCoordinatorNode) {
      const recruitBtn = document.createElement("button");
      recruitBtn.type = "button";
      recruitBtn.className = "coordinator-recruit-btn";
      recruitBtn.title = "Recrutar novo agente conectado abaixo do coordenador";
      recruitBtn.innerHTML = "👑 + Recrutar";
      recruitBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        void recruitFromCoordinator(node);
      });
      controls.append(recruitBtn);
    }

    if (node.kind === "terminal" || node.kind === "agent") {
      const expandBtn = document.createElement("button");
      expandBtn.type = "button";
      expandBtn.className = "node-expand-btn";
      expandBtn.title = "Expandir terminal ()";
      expandBtn.textContent = card.classList.contains("expanded") ? "⤡" : "⤢";
      expandBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        toggleCardExpansion(node, card);
        expandBtn.textContent = card.classList.contains("expanded") ? "⤡" : "⤢";
      });
      controls.append(expandBtn);

      header.addEventListener("dblclick", (e) => {
        if (e.target.closest("button") || e.target.closest("input")) return;
        toggleCardExpansion(node, card);
        expandBtn.textContent = card.classList.contains("expanded") ? "⤡" : "⤢";
      });
    }
    if (node.kind === "file" && node.payload?.type === "portal") {
      const portalExpand = document.createElement("button");
      portalExpand.type = "button";
      portalExpand.className = "node-expand-btn portal-expand-btn";
      const paintExpand = () => {
        portalExpand.textContent = node._expanded ? "⤡" : "⤢";
        portalExpand.title = node._expanded ? "Voltar ao tamanho anterior (Esc)" : "Expandir o portal para ocupar o canvas";
      };
      paintExpand();
      portalExpand.addEventListener("click", (e) => {
        e.stopPropagation();
        void togglePortalExpansion(node, card).then(paintExpand);
      });
      controls.append(portalExpand);
      header.addEventListener("dblclick", (e) => {
        if (e.target.closest("button") || e.target.closest("input")) return;
        void togglePortalExpansion(node, card).then(paintExpand);
      });
    }
    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "node-btn";
    delBtn.textContent = "×";
    delBtn.title = "Excluir nó";
    delBtn.addEventListener("click", async (e) => {
      e.stopPropagation();
      await deleteNodeAndTerminal(node.id);
    });
    controls.append(delBtn);
    header.append(controls);
    card.append(header);
    if (node.payload?.unloaded && (node.kind === "terminal" || node.kind === "agent")) {
      const veil = document.createElement("div");
      veil.className = "node-unloaded";
      const msg = document.createElement("span");
      msg.textContent = "Descarregado: o processo foi encerrado para liberar recursos.";
      const back = document.createElement("button");
      back.type = "button";
      back.className = "node-unloaded-btn";
      back.textContent = "Recarregar";
      back.addEventListener("click", (e) => {
        e.stopPropagation();
        void restartTerminalNode(node);
      });
      veil.append(msg, back);
      card.append(veil);
    }

    // Card Body (Terminal Puro 100% com emulação xterm.js real)
    if (node.kind === "terminal" || node.kind === "agent") {
      const body = document.createElement("div");
      body.className = "canvas-terminal-body pure-terminal";

      // 1. Container xterm.js moderno com ConPTY real e expansão 100%
      const xtermWrap = document.createElement("div");
      xtermWrap.className = "canvas-terminal-xterm-wrap";
      xtermWrap.dataset.terminalId = termId || "";

      // 2. Tela de espelho / fallback para testes do Playwright e leitores de tela
      const screen = document.createElement("pre");
      screen.className = "canvas-terminal-screen";
      screen.dataset.terminalId = termId || "";
      const currentOutput = termId ? (state.terminalOutputs.get(termId) ?? "") : "";
      screen.textContent = currentOutput || "Terminal pronto.\n";

      // Se xterm estiver disponível no window, montamos e deixamos o screen como mirror
      if (typeof window.Terminal === "function" && termId) {
        screen.classList.add("terminal-mirror"); // CSS: layout barato (ver style.css)
        screen.style.position = "absolute";
        screen.style.left = "-9999px";
        screen.style.width = "1px";
        screen.style.height = "1px";
        screen.style.opacity = "0";
        screen.style.pointerEvents = "none";

        let xtermEntry = state.xtermMap?.get(termId);
        if (!xtermEntry) {
          const xterm = new window.Terminal({
            cursorBlink: settings.terminalCursorBlink,
            cursorStyle: settings.terminalCursor,
            scrollback: settings.terminalScrollback,
            fontFamily: TERMINAL_FONTS[settings.terminalFontFamily],
            fontSize: settings.terminalFontSize,
            lineHeight: settings.terminalLineHeight,
            letterSpacing: settings.terminalLetterSpacing,
            convertEol: true,
            allowTransparency: false,
            drawBoldTextInBrightColors: true,
            minimumContrastRatio: 1,
            theme: {
              background: "#1c1c1f",
              // Paleta "Campbell" do Windows Terminal: as cores ANSI (PowerShell, git, ls, diffs) ficam como no terminal normal.
              foreground: "#cccccc",
              cursor: "#ffffff",
              cursorAccent: "#1c1c1f",
              selectionBackground: "rgba(255, 255, 255, 0.30)",
              black: "#0c0c0c",
              red: "#c50f1f",
              green: "#13a10e",
              yellow: "#c19c00",
              blue: "#0037da",
              magenta: "#881798",
              cyan: "#3a96dd",
              white: "#cccccc",
              brightBlack: "#767676",
              brightRed: "#e74856",
              brightGreen: "#16c60c",
              brightYellow: "#f9f1a5",
              brightBlue: "#3b78ff",
              brightMagenta: "#b4009e",
              brightCyan: "#61d6d6",
              brightWhite: "#f2f2f2",
              ...xtermThemeFor(node.payload),
            },
          });

          let fitAddon = null;
          if (window.FitAddon && window.FitAddon.FitAddon) {
            fitAddon = new window.FitAddon.FitAddon();
            xterm.loadAddon(fitAddon);
          }

          const wrapEl = document.createElement("div");
          wrapEl.className = "xterm-container-inner";
          xtermWrap.append(wrapEl);
          xterm.open(wrapEl);
          enableTerminalGpu(xterm);

          xterm.onData(async (data) => {
            if (!termId || !state.activeId) return;
            try {
              await call("terminal.write", {
                workspaceId: state.activeId,
                terminalId: termId,
                data,
              });
            } catch (err) {
              setStatus(`erro ao enviar tecla (${err.code ?? "?"})`, "error");
            }
          });

          if (currentOutput) {
            xterm.write(state.terminalRaw.get(termId) ?? currentOutput);
          }

          state.terminalRaw.delete(termId);
          xtermEntry = { term: xterm, fitAddon, element: wrapEl };
          if (!state.xtermMap) state.xtermMap = new Map();
          state.xtermMap.set(termId, xtermEntry);
        } else {
          xtermWrap.append(xtermEntry.element);
        }

        // Auto-fit com ResizeObserver para garantir expansão total (nunca minimizado)
        const doFit = () => {
          try {
            if (xtermEntry.fitAddon) {
              xtermEntry.fitAddon.fit();
              const cols = xtermEntry.term.cols || 80;
              const rows = xtermEntry.term.rows || 24;
              // O canvas é redesenhado o tempo todo: só avisa o daemon quando o tamanho realmente mudou.
              if (xtermEntry.sentCols === cols && xtermEntry.sentRows === rows) return;
              xtermEntry.sentCols = cols;
              xtermEntry.sentRows = rows;
              call("terminal.resize", {
                workspaceId: state.activeId,
                terminalId: termId,
                cols,
                rows,
              }).catch(() => {});
            }
          } catch {}
        };

        requestAnimationFrame(() => {
          doFit();
          setTimeout(doFit, 100);
          setTimeout(doFit, 300);
        });

        if (window.ResizeObserver) {
          const ro = new ResizeObserver(() => {
            requestAnimationFrame(doFit);
          });
          ro.observe(xtermWrap);
        }

        body.append(xtermWrap);
        body.append(screen);
      } else {
        // Fallback para ambientes sem xterm.js
        body.append(screen);
      }

      // 3. Linha de Comando Integrada (Prompt nativo contínuo com o terminal preto)
      const inputForm = document.createElement("form");
      inputForm.className = "canvas-terminal-input-bar prompt-line";
      inputForm.autocomplete = "off";

      const promptSym = document.createElement("span");
      promptSym.className = "canvas-terminal-prompt-symbol";
      promptSym.textContent = ">";
      inputForm.append(promptSym);

      const cmdInput = document.createElement("input");
      cmdInput.type = "text";
      cmdInput.className = "canvas-terminal-input";
      cmdInput.spellcheck = false;

      cmdInput.addEventListener("keydown", async (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c") {
          if (!cmdInput.value && termId) {
            e.preventDefault();
            await call("terminal.write", { workspaceId: state.activeId, terminalId: termId, data: "\x03" });
            showToast("Ctrl+C enviado", "warning", 800);
          }
        }
      });

      inputForm.append(cmdInput);

      const sendBtn = document.createElement("button");
      sendBtn.type = "submit";
      sendBtn.className = "canvas-terminal-send-btn";
      sendBtn.title = "Enviar";
      sendBtn.textContent = "↵";
      inputForm.append(sendBtn);

      inputForm.addEventListener("submit", async (submitEv) => {
        submitEv.preventDefault();
        const cmd = cmdInput.value;
        cmdInput.value = "";
        if (!termId) return;
        try {
          await call("terminal.write", {
            workspaceId: state.activeId,
            terminalId: termId,
            data: `${cmd}\r`,
          });
        } catch (writeErr) {
          setStatus(`erro ao enviar (${writeErr.code ?? "?"})`, "error");
        }
      });

      body.append(inputForm);
      body.append(buildChatPane(node, termId));

      // 4. Rodapé com o diretório atual (CWD)
      const footer = document.createElement("div");
      footer.className = "canvas-terminal-footer";
      footer.innerHTML = `
        <span class="cwd-icon">📁</span>
        <span class="cwd-text">~</span>
      `;
      body.append(footer);

      card.append(body);
    } else if (node.kind === "note") {
      renderStickyNoteCard(node, card);
    } else if (node.kind === "text") {
      renderTextNodeCard(node, card);
    } else if (node.kind === "file" && node.payload?.type === "portal") {
      renderPortalCard(node, card);
    } else if (node.kind === "file") {
      renderFileTreeCard(node, card, header, titleGroup);
    } else {
      const body = document.createElement("div");
      body.className = "node-body";
      const label = document.createElement("div");
      label.style.fontSize = "11px";
      label.textContent = typeof node.payload?.text === "string" ? node.payload.text : node.kind;
      body.append(label);
      card.append(body);
    }

    // Resize Handle
    const resizeHandle = document.createElement("div");
    resizeHandle.className = "node-resize-handle";
    card.append(resizeHandle);

    // Selection
    card.addEventListener("mousedown", async (e) => {
      if (state.connectingSourceId && state.connectingSourceId !== node.id) {
        e.stopPropagation();
        await connectNodes(state.connectingSourceId, node.id);
        state.connectingSourceId = null;
        for (const a of document.querySelectorAll(".node-anchor")) a.classList.remove("connecting-source");
        return;
      }
      if (e.target.closest("button") || e.target.closest("textarea") || e.target.closest("input")) return;
      state.selectedNodeId = node.id;
      for (const el of document.querySelectorAll(".canvas-card")) el.classList.remove("selected");
      card.classList.add("selected");
      updateNodeContextBar();
    });

    // Node Drag Handler
    setupNodeDrag(card, node, header);
    // Node Resize Handler
    setupNodeResize(card, node, resizeHandle);
    // Connection Drag Handlers (ambas as portas conectam)
    setupConnectionDrag(anchorIn, node);
    setupConnectionDrag(anchorOut, node);

    container.append(card);
  }

  updateNodeCount();
  updateTerminalCount();
  syncPortalOwnership();
  renderConnections();
  updateNodeContextBar();
}

async function connectNodes(fromNodeId, toNodeId) {
  if (!state.activeId || !fromNodeId || !toNodeId || fromNodeId === toNodeId) return;
  // Previne duplicação em qualquer sentido antes de chamar o daemon
  const alreadyConnected = state.connections.some(
    (c) => (c.from === fromNodeId && c.to === toNodeId) || (c.from === toNodeId && c.to === fromNodeId)
  );
  if (alreadyConnected) {
    setStatus("Nós já estão conectados", "saved");
    return;
  }
  const fromNode = state.nodes.find((n) => n.id === fromNodeId);
  const toNode = state.nodes.find((n) => n.id === toNodeId);
  const isRef = fromNode?.kind === "note" || toNode?.kind === "note";
  try {
    const conn = await call("connection.create", {
      workspaceId: state.activeId,
      from: fromNodeId,
      to: toNodeId,
      kind: isRef ? "ref" : "comm",
      directed: true,
    });
    state.connections.push(conn);
    renderConnections();
    setStatus("conectado com sucesso", "saved");
  } catch (err) {
    console.error("connectNodes failed:", err?.code, err?.message, err);
    if (err.code === "VALIDATION" && (err.message?.includes("already exists") || err.message?.includes("already connected"))) {
      try {
        state.connections = await call("connection.list", { workspaceId: state.activeId });
        renderConnections();
      } catch {}
      setStatus("Nós já estão conectados", "saved");
    } else {
      setStatus(`erro ao conectar (${err.message || err.code})`, "error");
    }
  }
}

function setupNodeDrag(card, node, handle) {
  handle.addEventListener("mousedown", (e) => {
    if (e.button !== 0 || e.target.closest("button")) return;
    // Clicar (ou arrastar) pela barra de título também seleciona o nó; o stopPropagation abaixo impedia isso.
    state.selectedNodeId = node.id;
    for (const el of document.querySelectorAll(".canvas-card")) el.classList.toggle("selected", el === card);
    updateNodeContextBar();
    if (node.payload?.locked) return;
    e.preventDefault();
    e.stopPropagation();

    const startMouseX = e.clientX;
    const startMouseY = e.clientY;
    const startNodeX = node.x;
    const startNodeY = node.y;
    const zoom = state.camera.zoom;

    const onMouseMove = (moveEv) => {
      const dx = (moveEv.clientX - startMouseX) / zoom;
      const dy = (moveEv.clientY - startMouseY) / zoom;
      node.x = Math.round(startNodeX + dx);
      node.y = Math.round(startNodeY + dy);
      card.style.left = `${node.x}px`;
      card.style.top = `${node.y}px`;
      renderConnections();
    };

    const onMouseUp = async () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      try {
        await call("node.update", { workspaceId: state.activeId, nodeId: node.id, patch: { x: node.x, y: node.y } });
      } catch {
        // ignore update error
      }
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  });
}

function setupNodeResize(card, node, handle) {
  handle.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    if (node.payload?.locked) return;
    e.preventDefault();
    e.stopPropagation();

    const startMouseX = e.clientX;
    const startMouseY = e.clientY;
    const startW = node.w;
    const startH = node.h;
    const zoom = state.camera.zoom;
    card.classList.add("resizing"); // sem a animação de tamanho enquanto arrasta: o card (e o navegador do portal) acompanham o mouse

    const onMouseMove = (moveEv) => {
      const dw = (moveEv.clientX - startMouseX) / zoom;
      const dh = (moveEv.clientY - startMouseY) / zoom;
      node.w = Math.max(160, Math.round(startW + dw));
      node.h = Math.max(120, Math.round(startH + dh));
      card.style.width = `${node.w}px`;
      card.style.height = `${node.h}px`;
      renderConnections();
    };

    const onMouseUp = async () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      card.classList.remove("resizing");
      try {
        await call("node.update", { workspaceId: state.activeId, nodeId: node.id, patch: { w: node.w, h: node.h } });
      } catch {
        // ignore
      }
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  });
}

function findNodeAtWorld(wx, wy, excludeId) {
  const tol = 30; // 30px de tolerância espacial em torno do card
  for (let i = state.nodes.length - 1; i >= 0; i--) {
    const n = state.nodes[i];
    if (n.id === excludeId) continue;
    if (wx >= n.x - tol && wx <= n.x + n.w + tol && wy >= n.y - tol && wy <= n.y + n.h + tol) {
      return n;
    }
  }
  return null;
}

function setupConnectionDrag(anchor, fromNode) {
  let isDragging = false;
  anchor.addEventListener("mousedown", async (e) => {
    if (e.button !== 0) return;
    e.stopPropagation();

    const startX = e.clientX;
    const startY = e.clientY;

    // Se já havia uma fonte de conexão ativa e clicamos em outro nó/âncora:
    if (state.connectingSourceId && state.connectingSourceId !== fromNode.id) {
      const srcId = state.connectingSourceId;
      state.connectingSourceId = null;
      for (const a of document.querySelectorAll(".node-anchor")) a.classList.remove("connecting-source");
      document.body.classList.remove("connection-mode");
      document.getElementById("toolbar-connect-mode")?.classList.remove("connection-active");
      await connectNodes(srcId, fromNode.id);
      return;
    }

    state.connectingSourceId = fromNode.id;
    for (const a of document.querySelectorAll(".node-anchor")) a.classList.remove("connecting-source");
    anchor.classList.add("connecting-source");
    isDragging = false;

    const zoom = state.camera.zoom;
    const camX = state.camera.x;
    const camY = state.camera.y;

    const isOut = anchor.classList.contains("node-anchor-out");
    const x1 = isOut ? (fromNode.x + fromNode.w) : fromNode.x;
    const y1 = fromNode.y + fromNode.h / 2;

    let tempPath = null;

    const onMouseMove = (moveEv) => {
      if (Math.hypot(moveEv.clientX - startX, moveEv.clientY - startY) > 5) {
        isDragging = true;
      }
      if (!isDragging) return;
      if (!tempPath) {
        tempPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
        tempPath.setAttribute("class", "connection-line temp");
        els.connectionsSvg.append(tempPath);
      }
      const rect = els.viewport.getBoundingClientRect();
      const targetWorldX = camX + (moveEv.clientX - rect.left) / zoom;
      const targetWorldY = camY + (moveEv.clientY - rect.top) / zoom;

      const sign = targetWorldX >= x1 ? 1 : -1;
      const dx = Math.max(30, Math.abs(targetWorldX - x1) * 0.45) * sign;
      tempPath.setAttribute("d", `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${targetWorldX - dx} ${targetWorldY}, ${targetWorldX} ${targetWorldY}`);

      // Deteção geométrica espacial + elemento sob o cursor
      const targetNode = findNodeAtWorld(targetWorldX, targetWorldY, fromNode.id);
      for (const c of document.querySelectorAll(".canvas-card")) c.classList.remove("can-connect-target");
      if (targetNode) {
        const c = document.querySelector(`.canvas-card[data-id="${targetNode.id}"]`);
        if (c) c.classList.add("can-connect-target");
      }
    };

    const onMouseUp = async (upEv) => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      if (tempPath) tempPath.remove();
      for (const c of document.querySelectorAll(".canvas-card")) c.classList.remove("can-connect-target");

      if (isDragging) {
        for (const a of document.querySelectorAll(".node-anchor")) a.classList.remove("connecting-source");
        document.body.classList.remove("connection-mode");
        document.getElementById("toolbar-connect-mode")?.classList.remove("connection-active");

        const rect = els.viewport.getBoundingClientRect();
        const targetWorldX = camX + (upEv.clientX - rect.left) / zoom;
        const targetWorldY = camY + (upEv.clientY - rect.top) / zoom;

        let targetNode = findNodeAtWorld(targetWorldX, targetWorldY, fromNode.id);
        if (!targetNode) {
          const targetEl = document.elementFromPoint(upEv.clientX, upEv.clientY);
          const targetCard = targetEl?.closest(".canvas-card");
          if (targetCard?.dataset?.id && targetCard.dataset.id !== fromNode.id) {
            targetNode = state.nodes.find((n) => n.id === targetCard.dataset.id);
          }
        }

        if (targetNode && targetNode.id !== fromNode.id) {
          await connectNodes(fromNode.id, targetNode.id);
        }
        state.connectingSourceId = null;
      } else {
        // Apenas clicou: entra em modo de conexão aguardando clique de destino
        setStatus("Clique no nó de destino para conectar (ou Esc para cancelar)", "saving");
      }
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  });
}

// ----------------------------------------------------
// Viewport Pan & Zoom
// ----------------------------------------------------
els.viewport.addEventListener("mousedown", (e) => {
  if (e.target !== els.viewport && e.target !== els.world) return;
  if (state.connectingSourceId) {
    state.connectingSourceId = null;
    for (const a of document.querySelectorAll(".node-anchor")) a.classList.remove("connecting-source");
    for (const c of document.querySelectorAll(".canvas-card")) c.classList.remove("can-connect-target");
  }
  // Arrastar com o botão esquerdo no fundo DESENHA uma área (ver "criar desenhando"); mover o canvas é botão do meio, Alt+arrastar ou a roda.
  if (e.button === 1 || (e.button === 0 && e.altKey)) {
    state.isPanning = true;
    state.panStart = { x: e.clientX, y: e.clientY };
    els.viewport.classList.add("panning");
  }
});

window.addEventListener("mousemove", (e) => {
  if (!state.isPanning) return;
  const dx = e.clientX - state.panStart.x;
  const dy = e.clientY - state.panStart.y;
  state.panStart = { x: e.clientX, y: e.clientY };
  moveCamera(-dx, -dy);
});

window.addEventListener("mouseup", () => {
  if (state.isPanning) {
    state.isPanning = false;
    els.viewport.classList.remove("panning");
  }
});

/**
 * A roda sobre algo que rola sozinho (terminal, conversa, nota, lista) rola ESSE conteúdo, não o canvas inteiro:
 * antes o canvas andava junto e o texto fugia enquanto se lia o histórico.
 */
function wheelBelongsToContent(target) {
  if (!(target instanceof Element)) return false;
  if (target.closest(".xterm")) return true; // inclusive tela alternada (Claude fullscreen), que usa a roda como mouse
  for (let el = target; el && el !== els.viewport; el = el.parentElement) {
    if (!el.closest(".canvas-card")) return false;
    const oy = getComputedStyle(el).overflowY;
    if ((oy === "auto" || oy === "scroll") && el.scrollHeight > el.clientHeight + 1) return true;
  }
  return false;
}

els.viewport.addEventListener("wheel", (e) => {
  if (!e.ctrlKey && wheelBelongsToContent(e.target)) return; // o conteúdo trata a roda; o canvas fica parado
  e.preventDefault();
  if (e.ctrlKey) {
    const direction = e.deltaY < 0 ? 1 : -1;
    stepZoom(direction);
  } else {
    moveCamera(e.deltaX * 0.8, e.deltaY * 0.8);
  }
}, { passive: false });

// ----------------------------------------------------
// Terminal Handling
// ----------------------------------------------------
function renderActiveTerminalOutput() {
  if (!state.activeTerminalId) {
    els.terminalOutput.textContent = state.activeId ? tr("Nenhum terminal aberto.") : tr("Nenhum workspace selecionado.");
    return;
  }
  const text = state.terminalOutputs.get(state.activeTerminalId) ?? "";
  els.terminalOutput.textContent = text;
  els.terminalOutput.scrollTop = els.terminalOutput.scrollHeight;
}

function renderTerminals() {
  els.terminalSelect.replaceChildren();
  const hasWorkspace = Boolean(state.activeId);
  els.terminalCreate.disabled = !hasWorkspace;

  if (!hasWorkspace || state.terminals.length === 0) {
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent = hasWorkspace ? "Nenhum terminal" : "Selecione um workspace";
    els.terminalSelect.append(opt);
    els.terminalSelect.disabled = true;
    els.terminalKill.disabled = true;
    els.terminalInput.disabled = true;
    state.activeTerminalId = null;
    renderActiveTerminalOutput();
    return;
  }

  els.terminalSelect.disabled = false;
  els.terminalKill.disabled = false;
  els.terminalInput.disabled = false;

  if (!state.activeTerminalId || !state.terminals.some((t) => t.id === state.activeTerminalId)) {
    state.activeTerminalId = state.terminals[0].id;
  }

  for (const t of state.terminals) {
    const opt = document.createElement("option");
    opt.value = t.id;
    opt.textContent = `${t.shell} (PID: ${t.pid}) [${t.state}]`;
    if (t.id === state.activeTerminalId) opt.selected = true;
    els.terminalSelect.append(opt);
  }

  renderActiveTerminalOutput();
}

function setEnabled(enabled) {
  for (const button of document.querySelectorAll("#toolbar button")) button.disabled = !enabled;
  els.terminalCreate.disabled = !enabled;
  if (!enabled) {
    els.terminalSelect.disabled = true;
    els.terminalKill.disabled = true;
    els.terminalInput.disabled = true;
  }
}

async function flushCamera() {
  if (!state.dirty || !state.activeId) return;
  clearTimeout(state.saveTimer);
  state.saveTimer = null;
  const { x, y, zoom } = state.camera;
  const workspaceId = state.activeId;
  state.dirty = false;
  try {
    await call("workspace.setCamera", { workspaceId, x, y, zoom });
    if (!state.dirty) setStatus("salvo", "saved");
  } catch (error) {
    state.dirty = true;
    setStatus(`erro ao salvar (${error.code})`, "error");
  }
}

function scheduleSave() {
  state.dirty = true;
  setStatus("salvando…", "saving");
  clearTimeout(state.saveTimer);
  state.saveTimer = setTimeout(() => void flushCamera(), SAVE_DELAY_MS);
}

function moveCamera(dx, dy) {
  state.camera = { ...state.camera, x: state.camera.x + dx / state.camera.zoom, y: state.camera.y + dy / state.camera.zoom };
  renderCamera();
  scheduleSave();
}

function stepZoom(direction) {
  const current = state.camera.zoom;
  const next =
    direction > 0
      ? (ZOOM_LEVELS.find((level) => level > current + 1e-9) ?? ZOOM_LEVELS.at(-1))
      : ([...ZOOM_LEVELS].reverse().find((level) => level < current - 1e-9) ?? ZOOM_LEVELS[0]);
  if (next === current) return;
  const cx = els.viewport.clientWidth / 2;
  const cy = els.viewport.clientHeight / 2;
  const worldX = state.camera.x + cx / current;
  const worldY = state.camera.y + cy / current;
  state.camera = { x: worldX - cx / next, y: worldY - cy / next, zoom: next };
  renderCamera();
  scheduleSave();
}

async function reloadTerminals() {
  if (!state.activeId) {
    state.terminals = [];
    state.activeTerminalId = null;
    renderTerminals();
    return;
  }
  try {
    const list = await call("terminal.list", { workspaceId: state.activeId });
    state.terminals = list;
    await Promise.all(
      list.map(async (t) => {
        if (!state.terminalOutputs.has(t.id)) {
          try {
            const sb = await call("terminal.scrollback", { workspaceId: state.activeId, terminalId: t.id });
            state.terminalOutputs.set(t.id, stripAnsi(sb.data));
            state.terminalRaw.set(t.id, sb.data);
          } catch {
            // ignore scrollback failure
          }
        }
      }),
    );
    renderTerminals();
    renderNodes();
  } catch {
    // ignore
  }
}

async function reloadCanvasData() {
  const id = state.activeId;
  if (!id) return;
  try {
    const [nodes, conns, agents] = await Promise.all([
      call("node.list", { workspaceId: id }),
      call("connection.list", { workspaceId: id }).catch(() => []),
      call("agent.list", { workspaceId: id }).catch(() => []),
    ]);
    if (state.activeId !== id) return;
    const known = new Set((state.nodes || []).map((n) => n.id));
    state.nodes = nodes;
    state.connections = conns;
    state.agents = agents;
    renderNodes();
    // Something an agent created (recruit, note create...) must be seen, not hidden off-screen.
    const fresh = nodes.filter((n) => !known.has(n.id));
    if (fresh.length > 0) revealNode(fresh[fresh.length - 1]);
    await reloadTerminals();
  } catch {
    // a transient failure just leaves the previous canvas on screen
  }
}

let canvasReloadTimer = null;
function scheduleCanvasReload() {
  clearTimeout(canvasReloadTimer);
  canvasReloadTimer = setTimeout(() => void reloadCanvasData(), 120);
}

async function select(id) {
  await flushCamera();
  try {
    const [ws, nodes, conns, agents] = await Promise.all([
      call("workspace.get", { workspaceId: id }),
      call("node.list", { workspaceId: id }),
      call("connection.list", { workspaceId: id }).catch(() => []),
      call("agent.list", { workspaceId: id }).catch(() => []),
    ]);
    state.activeId = id;
    window.__currentWorkspaceId = id;
    window.__reloadCanvas = () => select(state.activeId);
    window.__state = state;
    state.camera = { ...ws.camera };
    state.nodes = nodes;
    state.connections = conns;
    state.agents = agents;
    els.title.textContent = ws.name;
    setEnabled(true);
    setStatus("salvo", "saved");
    renderList();
    renderCamera();
    renderNodes();
    await reloadTerminals();
    await restoreAgentSessions(id);
    void refreshWorkspaceTerminalCounts();
    await call("appState.set", { key: "activeWorkspaceId", value: id });
    void assistant?.refresh();
  } catch (error) {
    setStatus(`erro (${error.code})`, "error");
  }
}

async function addFileTree(customX = null, customY = null) {
  if (!state.activeId) return;
  const { x, y, zoom } = state.camera;
  const w = 260;
  const h = 340;
  const offset = (state.nodes.length % 4) * 280;
  const cx = customX !== null ? Math.round(customX) : Math.round(x + els.viewport.clientWidth / 2 / zoom - w / 2) + offset - 140;
  const cy = customY !== null ? Math.round(customY) : Math.round(y + els.viewport.clientHeight / 2 / zoom - h / 2);
  try {
    const node = await call("node.add", {
      workspaceId: state.activeId,
      kind: "file",
      x: cx,
      y: cy,
      w,
      h,
      payload: {
        type: "fileTree",
      },
    });
    state.nodes = [...state.nodes, node];
    renderNodes();
    setStatus("árvore de arquivos criada", "saved");
  } catch (error) {
    setStatus(`erro (${error.code})`, "error");
  }
}

async function addPortal(customX = null, customY = null) {
  if (!state.activeId) return;
  const { x, y, zoom } = state.camera;
  const w = 480;
  const h = 340;
  const offset = (state.nodes.length % 3) * 500;
  const cx = customX !== null ? Math.round(customX) : Math.round(x + els.viewport.clientWidth / 2 / zoom - w / 2) + offset - 240;
  const cy = customY !== null ? Math.round(customY) : Math.round(y + els.viewport.clientHeight / 2 / zoom - h / 2);
  try {
    const node = await call("node.add", {
      workspaceId: state.activeId,
      kind: "file",
      x: cx,
      y: cy,
      w,
      h,
      payload: {
        type: "portal",
        url: "",
      },
    });
    state.nodes = [...state.nodes, node];
    renderNodes();
    setStatus("portal web criado", "saved");
  } catch (error) {
    setStatus(`erro (${error.code})`, "error");
  }
}

async function addNote(style = "normal") {
  if (!state.activeId) return;
  const { x, y, zoom } = state.camera;
  const w = style === "sticky" ? 180 : 220;
  const h = style === "sticky" ? 140 : 160;
  const offset = (state.nodes.length % 4) * 260;
  const cx = Math.round(x + els.viewport.clientWidth / 2 / zoom - w / 2) + offset - 130;
  const cy = Math.round(y + els.viewport.clientHeight / 2 / zoom - h / 2);
  try {
    const node = await call("node.add", {
      workspaceId: state.activeId,
      kind: "note",
      x: cx,
      y: cy,
      w,
      h,
      payload: { text: `Nota ${state.nodes.length + 1}`, style },
    });
    state.nodes = [...state.nodes, node];
    renderNodes();
  } catch (error) {
    setStatus(`erro (${error.code})`, "error");
  }
}

async function createTerminal(options = {}) {
  if (!state.activeId) return;
  const shell = options.shell || els.terminalShell.value;
  try {
    const term = await call("terminal.create", { workspaceId: state.activeId, shell });
    state.terminals.push(term);
    state.activeTerminalId = term.id;
    state.terminalOutputs.set(term.id, "");

    // Also spawn a terminal node on the canvas if requested
    if (options.spawnNode) {
      const { x, y, zoom } = state.camera;
      const w = 640;
      const h = 420;
      const offset = (state.nodes.length % 3) * 390;
      const cx = Math.round(x + els.viewport.clientWidth / 2 / zoom - w / 2) + offset - 190;
      const cy = Math.round(y + els.viewport.clientHeight / 2 / zoom - h / 2);
      const node = await call("node.add", {
        workspaceId: state.activeId,
        kind: "terminal",
        x: cx,
        y: cy,
        w,
        h,
        payload: { terminalId: term.id, shell },
      });
      state.nodes = [...state.nodes, node];
      renderNodes();
    }

    renderTerminals();
    els.terminalInput.focus();
  } catch (error) {
    setStatus(`erro ao criar terminal (${error.code ?? "?"})`, "error");
  }
}

async function writeTerminalCommand() {
  if (!state.activeId || !state.activeTerminalId) return;
  const text = els.terminalInput.value;
  els.terminalInput.value = "";
  try {
    await call("terminal.write", {
      workspaceId: state.activeId,
      terminalId: state.activeTerminalId,
      data: `${text}\r`,
    });
  } catch (error) {
    setStatus(`erro ao escrever no terminal (${error.code ?? "?"})`, "error");
  }
}

// ----------------------------------------------------
// Modern AI Presets & Modal Handling
// ----------------------------------------------------
const PRESET_CONFIGS = {
  // "Novo Terminal…" abre sem preset marcado, com nome e comando vazios; quem define é o usuário.
  none: { name: "", command: "", agent: false, monitor: true, role: "assistant", model: "local-shell", prompt: "" },
  claude: {
    name: "Claude Code",
    command: "claude",
    agent: true,
    monitor: true,
    role: "engineer",
    model: "claude-code",
    prompt: "Engenharia de software com testes rigorosos.",
  },
  codex: {
    name: "Codex",
    command: "codex",
    agent: true,
    monitor: true,
    role: "engineer",
    model: "gpt-4.5-preview",
    prompt: "Assistência e automação de desenvolvimento.",
  },
  antigravity: {
    name: "Antigravity",
    command: "agy",
    agent: true,
    monitor: true,
    role: "researcher",
    model: "antigravity",
    prompt: "Pesquisa, análise de código e protocolos.",
  },
  opencode: {
    name: "OpenCode",
    command: "opencode",
    agent: true,
    monitor: true,
    role: "engineer",
    model: "opencode-agent",
    prompt: "Agente multi-ferramentas para o canvas.",
  },
  shell: {
    name: "Shell",
    command: "",
    agent: false,
    monitor: false,
    role: "assistant",
    model: "local-shell",
    prompt: "",
  },
};

// ----------------------------------------------------
// Event Listeners & UI Controls
// ----------------------------------------------------
document.getElementById("add-project-folder")?.addEventListener("click", () => void addProjectFromFolder());

els.form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const name = els.name.value.trim();
  if (!name) return;
  try {
    const ws = await call("workspace.create", { name });
    els.name.value = "";
    state.workspaces = await call("workspace.list", {});
    await select(ws.id);
  } catch (error) {
    setStatus(`erro (${error.code})`, "error");
  }
});

document.getElementById("toolbar").addEventListener("click", (event) => {
  const action = event.target instanceof HTMLElement ? event.target.dataset.action : undefined;
  if (!action) return;
  if (action === "pan-left") moveCamera(-PAN_STEP_PX, 0);
  else if (action === "pan-right") moveCamera(PAN_STEP_PX, 0);
  else if (action === "pan-up") moveCamera(0, -PAN_STEP_PX);
  else if (action === "pan-down") moveCamera(0, PAN_STEP_PX);
  else if (action === "zoom-in") stepZoom(1);
  else if (action === "zoom-out") stepZoom(-1);
  else if (action === "add-note") void addNote();
  else if (action === "toggle-connect-mode") toggleConnectMode();
  else if (action === "add-text") void addTextNode();
  else if (action === "add-filetree") void addFileTree();
  else if (action === "add-portal") void addPortal();
  else if (action === "add-terminal") openTerminalModal(null, "none");
  else if (action === "reset-camera") {
    state.camera = { x: 0, y: 0, zoom: 1 };
    renderCamera();
    scheduleSave();
  }
});

els.terminalCreate.addEventListener("click", () => void createTerminal({ shell: els.terminalShell.value }));
els.terminalKill.addEventListener("click", () => void killActiveTerminal());
els.terminalSelect.addEventListener("change", () => {
  state.activeTerminalId = els.terminalSelect.value;
  renderActiveTerminalOutput();
});
els.terminalForm.addEventListener("submit", (e) => {
  e.preventDefault();
  void writeTerminalCommand();
});

if (api.onEvent) {
  api.onEvent((ev) => {
    if (!ev || typeof ev !== "object") return;
    if (ev.event === "portal.state") {
      onPortalState(ev.params);
    } else if (ev.event === "terminal.data") {
      queueTerminalData(ev.params.id, ev.params.workspaceId, ev.params.data);
    } else if (ev.event === "terminal.exit") {
      const { id, workspaceId, exitCode } = ev.params;
      const term = state.terminals.find((t) => t.id === id);
      if (term) {
        term.state = "exited";
        term.exitCode = exitCode;
        if (state.activeId === workspaceId) {
          renderTerminals();
          renderNodes();
        }
      }
      if (state.activeId !== workspaceId) void refreshWorkspaceTerminalCounts(workspaceId);
      // Fechar o terminal pelo app (ou encerrá-lo à força) não é falha: só avisa de erro quando o programa terminou sozinho com erro.
      const expected = closingTerminals.delete(id);
      if (exitCode !== 0 && !expected && exitCode !== FORCED_EXIT_CODE) {
        showToast(`Terminal ${id.slice(0, 8)} encerrou com erro (código ${exitCode})`, "error");
      }
    } else if (ev.event === "agent.state") {
      const { state: agentState, workspaceId } = ev.params;
      if (agentState === "waiting_review") {
        showToast("Agente aguarda revisão e intervenção humana!", "warning");
      } else if (agentState === "failed") {
        showToast("Agente encerrou com falha", "error");
      }
      if (state.activeId === workspaceId) {
        void reloadCanvasData();
      }
    } else if (ev.event === "user.notify") {
      showToast(`${ev.params.from ? ev.params.from + ": " : ""}${ev.params.message}`, "info");
      try {
        if (settings.systemNotifications && typeof Notification !== "undefined" && Notification.permission === "granted") {
          new Notification(ev.params.from || "Calixto AI", { body: ev.params.message });
        }
      } catch {
        // system notifications are best effort; the toast already told the user
      }
    } else if (ev.event === "app.farewell") {
      // o usuário está fechando o app: o processo principal espera a animação e a parada do daemon (ele decide quando sair)
      playFarewell({ title: tr("Até a próxima"), sub: tr("Encerrando seus agentes com segurança…"), reduced: Boolean(ev.params?.reduced) || Boolean(reducedMotionQuery?.matches) });
    } else if (ev.event === "agent.comm") {
      if (ev.params.workspaceId === state.activeId) commFx.handle(ev.params);
    } else if (ev.event === "canvas.changed") {
      // The CLI (an agent) added/removed/connected something: repaint without moving the camera.
      if (ev.params.workspaceId === state.activeId) scheduleCanvasReload();
    } else if (ev.event === "task.updated") {
      const { status: taskStatus, title: taskTitle } = ev.params;
      if (taskStatus === "completed") {
        showToast(`Tarefa concluída: ${taskTitle || "Sucesso"}`, "success");
      } else if (taskStatus === "failed") {
        showToast(`Tarefa falhou: ${taskTitle || "Erro"}`, "error");
      }
    } else if (ev.event === "daemon.reconnected") {
      void reloadTerminals();
      showToast("Conexão restabelecida", "info");
    }
  });
}

// Save camera on page hide/blur
window.addEventListener("pagehide", () => void flushCamera());
window.addEventListener("blur", () => void flushCamera());
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") void flushCamera();
});

// Os testes de cor leem o DOM do xterm; o desenho por GPU não tem DOM. Só eles pedem o modo DOM.
let forceDomTerminal = false;

/** Desenho do terminal pela GPU (WebGL): TUIs como Claude/agy repintam a tela o tempo todo e o DOM não acompanha. */
function enableTerminalGpu(xterm) {
  if (!settings.terminalGpu || forceDomTerminal || !window.WebglAddon?.WebglAddon) return;
  // O Chromium segura ~16 contextos WebGL e, ao passar disso, derruba os mais antigos (os terminais voltam ao DOM no meio do uso).
  // Com orçamento próprio os 12 primeiros ficam estáveis e os demais já nascem no DOM, sem perda de contexto.
  const live = new Set([...(state.xtermMap?.values() ?? [])].map((e) => e.term));
  for (const t of gpuTerminals) if (!live.has(t)) gpuTerminals.delete(t);
  if (gpuTerminals.size >= GPU_TERMINAL_BUDGET) return;
  try {
    const gl = new window.WebglAddon.WebglAddon();
    gl.onContextLoss(() => {
      gpuTerminals.delete(xterm);
      gl.dispose(); // sem contexto: volta ao DOM sozinho
    });
    xterm.loadAddon(gl);
    gpuTerminals.add(xterm);
  } catch {
    // sem WebGL: continua com o DOM
  }
}

async function boot() {
  setEnabled(false);
  const info = await api.startupInfo();
  forceDomTerminal = info?.domTerminal === true;
  if (info?.quarantined) {
    const parts = [`O banco de dados estava danificado e foi movido para a quarentena (${info.quarantined.reason}). Um banco novo foi criado.`];
    parts.push(info.suggestedBackup ? `Backup válido mais recente: ${info.suggestedBackup}. Nada foi restaurado automaticamente.` : "Nenhum backup válido foi encontrado.");
    els.banner.textContent = parts.join(" ");
    els.banner.hidden = false;
  }
  state.workspaces = await call("workspace.list", {});
  renderList();
  startUsagePolling();
  const { workspaceId } = await call("appState.resolveActiveWorkspace", {});
  if (workspaceId) await select(workspaceId);
}

boot()
  .catch((error) => setStatus(`erro ao iniciar (${error.code ?? "?"})`, "error"))
  .finally(() => {
    document.body.dataset.ready = "true";
    void startupFx?.finish();
  });

if (els.toggleSidebarBtn) {
  els.toggleSidebarBtn.addEventListener("click", () => {
    els.sidebar?.classList.toggle("collapsed");
  });
}

if (els.toggleTerminalBtn) {
  els.toggleTerminalBtn.addEventListener("click", () => {
    els.terminalPanel?.classList.toggle("minimized");
  });
}

if (els.terminalMinimize) {
  els.terminalMinimize.addEventListener("click", () => {
    els.terminalPanel?.classList.toggle("minimized");
  });
}

if (els.floatingDock) {
  els.floatingDock.addEventListener("click", (e) => {
    const btn = e.target.closest("button");
    if (!btn) return;
    const action = btn.dataset.action;
    if (action === "add-terminal") openTerminalModal(null, "none");
    else if (action === "add-filetree") void addFileTree();
    else if (action === "add-portal") void addPortal();
    else if (action === "add-note") void addNote();
    else if (action === "add-text") void addTextNode();
    else if (action === "toggle-connect-mode") toggleConnectMode(); // o botão fica no dock; antes só a tecla L funcionava
    else if (action === "reset-camera") {
      state.camera = { x: 0, y: 0, zoom: 1 };
      renderCamera();
      scheduleSave();
    }
  });
}

if (els.zoomWidget) {
  els.zoomWidget.addEventListener("click", (e) => {
    const btn = e.target.closest("button");
    if (!btn) return;
    const action = btn.dataset.action;
    if (action === "zoom-in") stepZoom(1);
    else if (action === "zoom-out") stepZoom(-1);
  });
}

if (els.catalogRefreshBtn) {
  els.catalogRefreshBtn.addEventListener("click", () => {
    void refreshCatalog();
  });
}
renderModelOptions();


// ====================================================
// Undo / Redo System
// ====================================================
const MAX_UNDO = 40;

function captureSnapshot(description) {
  const snapshot = {
    description,
    nodes: JSON.stringify(state.nodes),
    connections: JSON.stringify(state.connections),
  };
  state.undoStack.push(snapshot);
  if (state.undoStack.length > MAX_UNDO) state.undoStack.shift();
  state.redoStack = [];
}

async function applySnapshot(snapshot) {
  state.nodes = JSON.parse(snapshot.nodes);
  state.connections = JSON.parse(snapshot.connections);
  renderNodes();
  renderConnections();
  if (state.activeId) {
    for (const n of state.nodes) {
      call("node.update", { workspaceId: state.activeId, nodeId: n.id, patch: { x: n.x, y: n.y, w: n.w, h: n.h } }).catch(() => {});
    }
  }
}

function showUndoIndicator(msg) {
  const el = document.getElementById("undo-indicator");
  if (!el) return;
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(el._timer);
  el._timer = setTimeout(() => el.classList.remove("show"), 1800);
}

// ====================================================
// Rubber-Band Multi-Selection (Marquee)
// ====================================================
let marqueeEl = null;
let marqueeStart = null;
let drawPalette = null; // paleta de criação aberta depois de desenhar uma área vazia
let drawDraftEl = null; // retângulo que continua na tela enquanto a paleta está aberta

const DRAW_OPTIONS = [
  ["terminal", ">_", "Terminal", "Shell pronto aqui"],
  ["agent", "🤖", "Agente", "Com responsabilidade"],
  ["note", "📝", "Nota", "Anotação rápida"],
  ["text", "T", "Texto", "Título ou seção"],
  ["filetree", "📁", "Arquivos", "Árvore do projeto"],
  ["portal", "🌐", "Portal", "Navegador no canvas"],
];

function closeDrawPalette() {
  drawPalette?.remove();
  drawPalette = null;
  drawDraftEl?.remove();
  drawDraftEl = null;
}

/** Faz o cartão recém-criado "crescer" no lugar do retângulo desenhado. */
function popNode(id) {
  requestAnimationFrame(() => {
    const card = document.querySelector('.canvas-card[data-id="' + id + '"]');
    if (!card) return;
    card.classList.add("pop-in");
    setTimeout(() => card.classList.remove("pop-in"), 520);
  });
}

async function createInDrawnArea(kind, r) {
  if (!state.activeId) return;
  const rect = { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) };
  try {
    if (kind === "terminal") {
      const node = await createTerminalNode({ preset: "none", shell: settings.defaultShell, world: { x: rect.x, y: rect.y }, w: rect.w, h: rect.h, exact: true });
      if (node) popNode(node.id);
      return;
    }
    if (kind === "agent") {
      openTerminalModal(null, "none", rect);
      ntShowTab("agent"); // já abre na aba onde se escolhe a responsabilidade
      return;
    }
    const spec = {
      note: { nodeKind: "note", payload: { text: "Nota " + (state.nodes.length + 1), style: "normal" } },
      text: { nodeKind: "text", payload: { text: "Texto Livre / Seção" } },
      filetree: { nodeKind: "file", payload: { type: "fileTree" } },
      portal: { nodeKind: "file", payload: { type: "portal", url: "" } },
    }[kind];
    if (!spec) return;
    captureSnapshot("criar desenhando");
    const node = await call("node.add", { workspaceId: state.activeId, exact: true, kind: spec.nodeKind, ...rect, payload: spec.payload });
    state.nodes = [...state.nodes, node];
    renderNodes();
    popNode(node.id);
  } catch (error) {
    setStatus("erro (" + (error.code ?? "?") + ")", "error");
  }
}

function openDrawPalette(worldRect, screenRect) {
  closeDrawPalette();
  const palette = document.createElement("div");
  palette.id = "draw-palette";
  palette.className = "draw-palette";
  palette.setAttribute("role", "menu");
  palette.setAttribute("aria-label", "Criar na área desenhada");
  const hint = document.createElement("div");
  hint.className = "draw-palette-hint";
  hint.textContent = "Criar aqui";
  palette.append(hint);
  const grid = document.createElement("div");
  grid.className = "draw-palette-grid";
  DRAW_OPTIONS.forEach(([kind, icon, label, sub], i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "draw-opt";
    b.dataset.kind = kind;
    b.setAttribute("role", "menuitem");
    b.title = sub;
    b.style.setProperty("--i", String(i));
    const ic = document.createElement("span");
    ic.className = "draw-opt-icon";
    ic.textContent = icon;
    const lb = document.createElement("span");
    lb.className = "draw-opt-label";
    lb.textContent = label;
    b.append(ic, lb);
    b.addEventListener("mousedown", (ev) => ev.stopPropagation());
    b.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const area = worldRect;
      closeDrawPalette();
      void createInDrawnArea(kind, area);
    });
    grid.append(b);
  });
  palette.append(grid);
  document.body.append(palette);
  // abaixo do retângulo; se não couber, acima; sempre dentro da janela
  const pw = palette.offsetWidth;
  const ph = palette.offsetHeight;
  let left = screenRect.left + screenRect.width / 2 - pw / 2;
  let top = screenRect.bottom + 12;
  if (top + ph > window.innerHeight - 8) top = Math.max(8, screenRect.top - ph - 12);
  left = Math.max(8, Math.min(window.innerWidth - pw - 8, left));
  palette.style.left = left + "px";
  palette.style.top = top + "px";
  drawPalette = palette;
}

els.viewport?.addEventListener("mousedown", (e) => {
  if (e.target !== els.viewport && e.target !== els.world && e.target !== document.getElementById("nodes-container")) return;
  closeDrawPalette();
  if (e.button === 0 && !e.shiftKey && !e.altKey && !state.connectingSourceId) {
    marqueeStart = { x: e.clientX, y: e.clientY };
  }
});

window.addEventListener("mousemove", (e) => {
  if (!marqueeStart || state.isPanning) return;
  if (!(e.buttons & 1)) {
    marqueeStart = null; // soltou fora da janela: não deixa um retângulo seguindo o mouse
    return;
  }
  const x1 = Math.min(e.clientX, marqueeStart.x);
  const y1 = Math.min(e.clientY, marqueeStart.y);
  const x2 = Math.max(e.clientX, marqueeStart.x);
  const y2 = Math.max(e.clientY, marqueeStart.y);
  if (!marqueeEl) {
    if (x2 - x1 < 5 && y2 - y1 < 5) return; // clique simples não desenha
    marqueeEl = document.createElement("div");
    marqueeEl.className = "marquee-rect";
    document.body.appendChild(marqueeEl);
  }
  marqueeEl.style.left = x1 + "px";
  marqueeEl.style.top = y1 + "px";
  marqueeEl.style.width = x2 - x1 + "px";
  marqueeEl.style.height = y2 - y1 + "px";
  const z = state.camera.zoom;
  marqueeEl.dataset.size = Math.round((x2 - x1) / z) + " × " + Math.round((y2 - y1) / z);
});

window.addEventListener("mouseup", () => {
  marqueeStart = null;
  if (!marqueeEl) return;
  const el = marqueeEl;
  marqueeEl = null;
  const rect = el.getBoundingClientRect();
  const vpRect = els.viewport.getBoundingClientRect();
  const { x: camX, y: camY, zoom } = state.camera;
  const worldX1 = camX + (rect.left - vpRect.left) / zoom;
  const worldY1 = camY + (rect.top - vpRect.top) / zoom;
  const worldX2 = camX + (rect.right - vpRect.left) / zoom;
  const worldY2 = camY + (rect.bottom - vpRect.top) / zoom;

  state.selectedNodeIds.clear();
  for (const node of state.nodes) {
    const cx = node.x + node.w / 2;
    const cy = node.y + node.h / 2;
    if (cx >= worldX1 && cx <= worldX2 && cy >= worldY1 && cy <= worldY2) {
      state.selectedNodeIds.add(node.id);
    }
  }
  renderNodes();
  // Área vazia e grande o bastante: oferece criar algo EXATAMENTE ali (o retângulo fica até escolher ou dispensar).
  if (state.selectedNodeIds.size === 0 && state.activeId && rect.width >= 90 && rect.height >= 60) {
    el.classList.add("draft");
    openDrawPalette({ x: worldX1, y: worldY1, w: worldX2 - worldX1, h: worldY2 - worldY1 }, rect);
    drawDraftEl = el; // depois: abrir a paleta fecha a anterior (e o retângulo dela)
  } else {
    el.remove();
  }
});

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && drawPalette) closeDrawPalette();
});

// ====================================================
// Modal "Novo Terminal" unificado (terminais e agentes)
// ====================================================
const ntEl = (id) => document.getElementById(id);

function ntSetPreset(preset) {
  const cfg = PRESET_CONFIGS[preset] || PRESET_CONFIGS.none;
  state.selectedPreset = preset;
  for (const c of document.querySelectorAll(".quickstart-card")) c.classList.toggle("active", c.dataset.preset === preset);
  ntEl("terminal-name-input").value = cfg.name;
  ntEl("terminal-init-cmd-input").value = cfg.command;
  ntSelectRole(null);
  ntEl("terminal-monitor-checkbox").checked = Boolean(cfg.monitor);
}

let ntRoles = [];
let ntRole = null;
let ntEditNodeId = null;
let ntRoleFilter = "all";

function ntSelectRole(role) {
  ntRole = role;
  ntEl("role-remove").hidden = !role;
  renderRoleList();
}

function renderRoleList() {
  const list = ntEl("role-list");
  if (!list) return;
  const q = ntEl("role-search").value.trim().toLowerCase();
  list.replaceChildren();
  const matches = ntRoles.filter(
    (r) =>
      (ntRoleFilter === "all" || (ntRoleFilter === "custom") === Boolean(r.custom)) &&
      (!q || `${r.name} ${r.description}`.toLowerCase().includes(q)),
  );
  for (const r of matches) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "role-row" + (ntRole?.id === r.id ? " selected" : "");
    const title = document.createElement("strong");
    title.textContent = r.name;
    const desc = document.createElement("small");
    desc.textContent = r.description;
    row.append(title, desc);
    row.addEventListener("click", () => ntSelectRole(ntRole?.id === r.id ? null : r));
    const item = document.createElement("div");
    item.className = "role-item";
    item.appendChild(row);
    if (r.custom) {
      const del = document.createElement("button");
      del.type = "button";
      del.className = "role-delete";
      del.title = "Apagar esta responsabilidade";
      del.setAttribute("aria-label", "Apagar responsabilidade " + r.name);
      del.textContent = "×";
      del.addEventListener("click", async () => {
        try {
          await call("role.delete", { id: r.id });
          if (ntRole?.id === r.id) ntRole = null;
          await loadNtRoles();
          ntEl("role-remove").hidden = !ntRole;
        } catch (err) {
          setStatus("erro ao apagar responsabilidade (" + (err.code || "?") + ")", "error");
        }
      });
      item.appendChild(del);
    }
    list.appendChild(item);
  }
  if (matches.length === 0) {
    const empty = document.createElement("div");
    empty.className = "nt-hint";
    empty.textContent = ntRoles.length === 0 ? "Você ainda não criou nenhuma responsabilidade. Use “+ Nova Responsabilidade”." : "Nenhuma responsabilidade encontrada.";
    list.appendChild(empty);
  }
}

async function loadNtRoles() {
  try {
    ntRoles = await call("role.list", {});
  } catch {
    ntRoles = [];
  }
  renderRoleList();
}

function ntToggleNewRole(open) {
  ntEl("role-new-form").hidden = !open;
  ntEl("role-new").hidden = open;
  if (open) ntEl("role-new-name").focus();
}

function ntApplyNewDefaults() {
  const d = loadNewDefaults();
  const color = hexOr(d?.color, "#0a84ff");
  ntEl("terminal-color-input").value = color;
  if (!ntMarkActive("#color-swatches .swatch[data-color]", "color", color)) {
    for (const o of document.querySelectorAll("#color-swatches .swatch")) o.classList.remove("active");
    ntEl("terminal-color-input").closest(".swatch")?.classList.add("active");
  }
  ntMarkActive(".icon-cell", "icon", typeof d?.icon === "string" ? d.icon : "");
  ntMarkActive(".theme-card", "theme", d?.theme || settings.terminalTheme);
  ntEl("theme-custom-bg").value = hexOr(d?.themeCustom?.bg, "#101418");
  ntEl("theme-custom-fg").value = hexOr(d?.themeCustom?.fg, "#e6edf3");
  ntEl("theme-custom-row").hidden = (d?.theme || settings.terminalTheme) !== "custom";
}

function ntShowLook(which) {
  for (const b of document.querySelectorAll("#look-seg .nt-seg-btn")) b.classList.toggle("active", b.dataset.look === which);
  ntEl("look-terminal").hidden = which !== "terminal";
  ntEl("look-chat").hidden = which !== "chat";
}

function ntMarkActive(selector, attr, value) {
  let hit = false;
  for (const el of document.querySelectorAll(selector)) {
    const on = el.dataset[attr] === value;
    el.classList.toggle("active", on);
    hit = hit || on;
  }
  return hit;
}

function ntSetEditing(editing) {
  ntEl("terminal-create-modal").querySelector(".nt-card").classList.toggle("nt-editing", editing);
  ntEl("terminal-modal-title").textContent = editing ? "Editar Terminal" : "Novo Terminal";
  ntEl("terminal-modal-submit").textContent = editing ? "Salvar" : "Criar";
}

/** Abre o mesmo modal já preenchido com os dados de um terminal/agente existente. */
async function openEditNodeModal(nodeId) {
  const node = state.nodes.find((n) => n.id === nodeId);
  if (!node || (node.kind !== "terminal" && node.kind !== "agent")) return;
  const p = node.payload || {};
  const modal = ntEl("terminal-create-modal");
  ntEditNodeId = nodeId;
  ntSetEditing(true);
  ntShowTab("details");
  ntEl("role-search").value = "";
  ntToggleNewRole(false);
  ntRoleFilter = "all";
  for (const f of document.querySelectorAll(".role-filter")) f.classList.toggle("active", f.dataset.filter === "all");
  ntEl("terminal-name-input").value = p.name || "";
  ntEl("terminal-init-cmd-input").value = p.command || "";
  ntEl("terminal-cwd-input").value = p.cwd || "";
  ntEl("terminal-monitor-checkbox").checked = Boolean(p.monitorActivity);
  ntEl("terminal-coordinator-checkbox").checked = Boolean(p.isManager);
  ntEl("terminal-shell-select").value = p.shell === "cmd" ? "cmd" : "powershell";
  // O ambiente de um terminal que já existe não muda por aqui (o processo já está rodando): só mostra onde ele roda.
  void fillEnvironmentSelect(p.shell === "wsl" ? `wsl:${p.distro ?? ""}` : "local").then(() => {
    ntEl("terminal-env-select").disabled = true;
  });
  ntEl("terminal-color-input").value = /^#[0-9a-fA-F]{6}$/.test(p.color || "") ? p.color : "#0a84ff";
  ntMarkActive("#color-swatches .swatch[data-color]", "color", p.color || "#0a84ff");
  if (!ntMarkActive(".icon-cell", "icon", p.icon || "")) ntMarkActive(".icon-cell", "icon", "");
  ntMarkActive(".theme-card", "theme", p.theme || "system");
  ntEl("theme-custom-bg").value = hexOr(p.themeCustom?.bg, "#101418");
  ntEl("theme-custom-fg").value = hexOr(p.themeCustom?.fg, "#e6edf3");
  ntEl("theme-custom-row").hidden = p.theme !== "custom";
  ntEl("chat-start").checked = Boolean(p.startInChat);
  ntEl("chat-font").value = p.chatFont || "system";
  ntEl("chat-size").value = String(chatFontSize(p));
  ntUpdateChatPreview();
  ntShowLook("terminal");
  state.selectedPreset = p.preset || "shell";
  await loadNtRoles();
  ntSelectRole(p.roleName ? ntRoles.find((r) => r.name === p.roleName) || null : null);
  modal._clickPos = null;
  modal.hidden = false;
  ntEl("terminal-name-input").focus();
}

/** Escreve a responsabilidade no terminal do agente vivo, como se o usuário a tivesse digitado. */
async function deliverResponsibility(terminalId, roleName, instructions) {
  const text = `A partir de agora sua responsabilidade é "${roleName}".${instructions ? ` Instruções: ${instructions.replace(/\s+/g, " ").trim()}` : ""}`;
  try {
    try {
      // pelo daemon: com o Language Engine ligado o texto vai no idioma do agente; desligado, é digitado como sempre
      await call("terminal.instruct", { workspaceId: state.activeId, terminalId, text });
    } catch (err) {
      if (err.code !== "METHOD_NOT_FOUND" && err.code !== "INVALID_PARAMS") throw err;
      await call("terminal.write", { workspaceId: state.activeId, terminalId, data: text });
      await new Promise((resolve) => setTimeout(resolve, 600)); // TUIs (Claude, agy) tratam texto + Enter juntos como colagem
      await call("terminal.write", { workspaceId: state.activeId, terminalId, data: "\r" });
    }
  } catch {
    showToast("Não consegui avisar o agente da nova responsabilidade", "error");
  }
}

async function saveEditedNode() {
  const node = state.nodes.find((n) => n.id === ntEditNodeId);
  if (!node) return;
  const name = ntEl("terminal-name-input").value.trim() || node.payload?.name || "Terminal";
  const command = ntEl("terminal-init-cmd-input").value.trim();
  const cwd = ntEl("terminal-cwd-input").value.trim();
  const isCoordinator = ntEl("terminal-coordinator-checkbox").checked;
  const icon = document.querySelector(".icon-cell.active")?.dataset.icon || "";
  const payload = { ...(node.payload || {}) };
  Object.assign(payload, {
    name,
    color: ntEl("terminal-color-input").value,
    theme: document.querySelector(".theme-card.active")?.dataset.theme || "system",
    themeCustom: { bg: ntEl("theme-custom-bg").value, fg: ntEl("theme-custom-fg").value },
    startInChat: ntEl("chat-start").checked,
    chatFont: ntEl("chat-font").value,
    chatFontSize: Number(ntEl("chat-size").value) || 13,
    monitorActivity: ntEl("terminal-monitor-checkbox").checked,
    isManager: isCoordinator,
  });
  for (const [k, v] of [["command", command], ["cwd", cwd], ["icon", icon]]) {
    if (v) payload[k] = v;
    else delete payload[k];
  }
  let agent = state.agents.find((a) => a.nodeId === node.id);
  const previousRoleName = node.payload?.roleName;
  if (!agent && ntRole) {
    agent = await call("agent.create", { workspaceId: state.activeId, nodeId: node.id, name, role: ntRole.custom ? "assistant" : ntRole.id, systemPrompt: ntRole.systemPrompt || "", model: node.payload?.model || "custom" });
    state.agents.push(agent);
    payload.model = node.payload?.model || "custom";
  }
  if (agent) {
    payload.roleName = ntRole?.name || undefined;
    if (!payload.roleName) delete payload.roleName;
    payload.role = ntRole && !ntRole.custom ? ntRole.id : "assistant";
    payload.prompt = ntRole?.systemPrompt || "";
  }
  captureSnapshot("editar terminal");
  const updated = await call("node.update", { workspaceId: state.activeId, nodeId: node.id, patch: { payload } });
  Object.assign(node, updated);
  // o terminal já aberto troca de tema na hora (o xterm guarda o tema da criação)
  const live = state.xtermMap?.get(node.payload?.terminalId)?.term;
  if (live) {
    try {
      live.options.theme = { ...live.options.theme, ...xtermThemeFor(node.payload) };
    } catch {
      // tema só vale no próximo terminal
    }
  }
  if (agent) {
    const next = await call("agent.update", { workspaceId: state.activeId, agentId: agent.id, name, role: payload.role, systemPrompt: payload.prompt });
    Object.assign(agent, next);
  }
  // Responsabilidade nova: o agente que já está rodando precisa ficar sabendo (o que foi gravado só vale para o próximo início).
  const terminalId = node.payload?.terminalId;
  if (agent && terminalId && payload.roleName && payload.roleName !== previousRoleName) {
    void deliverResponsibility(terminalId, payload.roleName, payload.prompt);
  }
  renderNodes();
  setStatus(`${name} atualizado`, "saved");
}

function ntShowTab(tab) {
  for (const t of document.querySelectorAll(".nt-tab")) t.classList.toggle("active", t.dataset.ntTab === tab);
  for (const p of document.querySelectorAll(".nt-pane")) p.hidden = p.dataset.ntPane !== tab;
}

function openTerminalModal(clickPos, preset, drawnRect = null) {
  if (!state.activeId) return;
  const modal = ntEl("terminal-create-modal");
  if (!modal) return;
  ntEditNodeId = null;
  ntSetEditing(false);
  modal._clickPos = clickPos;
  modal._drawRect = drawnRect; // área desenhada no canvas: o nó nasce exatamente nela
  ntShowTab("details");
  ntEl("role-search").value = "";
  ntToggleNewRole(false);
  ntRoleFilter = "all";
  for (const f of document.querySelectorAll(".role-filter")) f.classList.toggle("active", f.dataset.filter === "all");
  ntSetPreset(preset || "none");
  ntApplyNewDefaults();
  ntEl("terminal-shell-select").value = settings.defaultShell;
  ntEl("terminal-env-select").disabled = false;
  void fillEnvironmentSelect("local");
  ntEl("chat-start").checked = false;
  ntEl("chat-font").value = "system";
  ntEl("chat-size").value = "13";
  ntUpdateChatPreview();
  ntShowLook("terminal");
  void loadNtRoles();
  ntEl("terminal-coordinator-checkbox").checked = false;
  modal.hidden = false;
  ntEl("terminal-name-input").focus();
  ntEl("terminal-name-input").select();
}

function closeTerminalModal() {
  const modal = ntEl("terminal-create-modal");
  if (modal) modal.hidden = true;
}

ntEl("terminal-modal-cancel")?.addEventListener("click", closeTerminalModal);
ntEl("terminal-create-modal")?.addEventListener("mousedown", (e) => {
  if (e.target === e.currentTarget) closeTerminalModal();
});
for (const card of document.querySelectorAll(".quickstart-card")) {
  card.addEventListener("click", () => ntSetPreset(card.dataset.preset));
}
ntEl("terminal-cwd-browse")?.addEventListener("click", async () => {
  try {
    const { path } = await api.pickDirectory(ntEl("terminal-cwd-input").value.trim());
    if (typeof path === "string" && path) ntEl("terminal-cwd-input").value = path;
  } catch {
    showToast("Não foi possível abrir o seletor de pasta", "error");
  }
});
ntEl("role-search")?.addEventListener("input", renderRoleList);
for (const b of document.querySelectorAll("#look-seg .nt-seg-btn")) b.addEventListener("click", () => ntShowLook(b.dataset.look));
ntEl("chat-font")?.addEventListener("change", ntUpdateChatPreview);
ntEl("chat-size")?.addEventListener("input", ntUpdateChatPreview);
for (const f of document.querySelectorAll(".role-filter")) {
  f.addEventListener("click", () => {
    ntRoleFilter = f.dataset.filter;
    for (const o of document.querySelectorAll(".role-filter")) o.classList.toggle("active", o === f);
    renderRoleList();
  });
}
for (const c of document.querySelectorAll(".icon-cell")) {
  c.addEventListener("click", () => {
    for (const o of document.querySelectorAll(".icon-cell")) o.classList.toggle("active", o === c);
  });
}
for (const c of document.querySelectorAll(".theme-card")) {
  c.addEventListener("click", () => {
    for (const o of document.querySelectorAll(".theme-card")) o.classList.toggle("active", o === c);
    ntEl("theme-custom-row").hidden = c.dataset.theme !== "custom";
  });
}
ntEl("role-remove")?.addEventListener("click", () => ntSelectRole(null));
ntEl("role-new")?.addEventListener("click", () => ntToggleNewRole(true));
ntEl("role-new-cancel")?.addEventListener("click", () => ntToggleNewRole(false));
ntEl("role-new-save")?.addEventListener("click", async () => {
  const name = ntEl("role-new-name").value.trim();
  if (!name) return;
  const systemPrompt = ntEl("role-new-prompt").value.trim();
  try {
    const created = await call("role.create", { name, systemPrompt });
    await loadNtRoles();
    ntEl("role-new-name").value = "";
    ntEl("role-new-prompt").value = "";
    ntToggleNewRole(false);
    ntSelectRole(ntRoles.find((r) => r.id === created.id) || null);
  } catch (err) {
    setStatus("erro ao criar responsabilidade (" + (err.code || "?") + ")", "error");
  }
});
for (const sw of document.querySelectorAll("#color-swatches .swatch[data-color]")) {
  sw.addEventListener("click", () => {
    for (const o of document.querySelectorAll("#color-swatches .swatch")) o.classList.remove("active");
    sw.classList.add("active");
    ntEl("terminal-color-input").value = sw.dataset.color;
  });
}
ntEl("terminal-color-input")?.addEventListener("input", (e) => {
  for (const o of document.querySelectorAll("#color-swatches .swatch")) o.classList.remove("active");
  e.target.closest(".swatch")?.classList.add("active");
});
for (const tab of document.querySelectorAll(".nt-tab")) {
  tab.addEventListener("click", () => ntShowTab(tab.dataset.ntTab));
}

/**
 * Cria um terminal (ou agente) no canvas. Usada pelo modal "Novo Terminal", pelo menu de contexto
 * (criação rápida por preset) e por Duplicar/Colar.
 * opts.clickPos = ponto de tela; opts.world = ponto do canvas; sem nenhum, usa o centro da vista.
 */
async function createTerminalNode(opts) {
  if (!state.activeId) return null;
  const cfg = PRESET_CONFIGS[opts.preset] || PRESET_CONFIGS.none;
  const isAgent = opts.isAgent ?? Boolean(cfg.agent);
  const shell = normalizeShell(opts.shell);
  const distro = shell === "wsl" && opts.distro && WSL_DISTRO_RE.test(opts.distro) ? opts.distro : undefined;
  const name = opts.name || cfg.name || "Terminal";
  const command = opts.command || undefined;
  const cwd = opts.cwd || workspaceDir(state.workspaces.find((w) => w.id === state.activeId)) || undefined;
  const role = opts.role || "assistant";
  const model = opts.model || cfg.model || (isAgent ? "custom" : undefined);
  const w = opts.w || 640;
  const h = opts.h || 420;

  const term = await call("terminal.create", {
    workspaceId: state.activeId,
    shell,
    ...(distro ? { distro } : {}),
    ...(command ? { command } : {}),
    ...(cwd ? { cwd } : {}),
  });
  state.terminals.push(term);
  state.activeTerminalId = term.id;
  state.terminalOutputs.set(term.id, "");

  const { x, y, zoom } = state.camera;
  let cx;
  let cy;
  if (opts.world) {
    cx = Math.round(opts.world.x);
    cy = Math.round(opts.world.y);
  } else if (opts.clickPos) {
    const vpRect = els.viewport.getBoundingClientRect();
    cx = Math.round(x + (opts.clickPos.x - vpRect.left) / zoom - 180);
    cy = Math.round(y + (opts.clickPos.y - vpRect.top) / zoom - 130);
  } else {
    const offset = (state.nodes.length % 3) * 680;
    cx = Math.round(x + els.viewport.clientWidth / 2 / zoom - w / 2) + offset - 340;
    cy = Math.round(y + els.viewport.clientHeight / 2 / zoom - h / 2);
  }

  captureSnapshot(isAgent ? "criação de agente" : "criação de terminal");

  const node = await call("node.add", {
    workspaceId: state.activeId,
    ...(opts.exact ? { exact: true } : {}),
    kind: isAgent ? "agent" : "terminal",
    x: cx,
    y: cy,
    w,
    h,
    payload: {
      terminalId: term.id,
      shell,
      ...(distro ? { distro } : {}),
      name,
      ...(command ? { command } : {}),
      ...(cwd ? { cwd } : {}),
      ...(opts.color ? { color: opts.color } : {}),
      ...(opts.icon ? { icon: opts.icon } : {}),
      theme: opts.theme || "system",
      viewMode: opts.viewMode === "chat" || opts.startInChat ? "chat" : "terminal",
      ...(opts.startInChat ? { startInChat: true } : {}),
      ...(opts.chatFont && opts.chatFont !== "system" ? { chatFont: opts.chatFont } : {}),
      ...(opts.chatFontSize && Number(opts.chatFontSize) !== 13 ? { chatFontSize: Number(opts.chatFontSize) } : {}),
      ...(opts.theme === "custom" && opts.themeCustom ? { themeCustom: opts.themeCustom } : {}),
      monitorActivity: opts.monitorActivity ?? Boolean(cfg.monitor),
      isManager: Boolean(opts.isCoordinator),
      ...(isAgent ? { role, model, preset: opts.preset, prompt: opts.prompt || "", ...(opts.roleName ? { roleName: opts.roleName } : {}) } : {}),
    },
  });
  state.nodes.push(node);

  if (isAgent) {
    const agent = await call("agent.create", {
      workspaceId: state.activeId,
      nodeId: node.id,
      name,
      role,
      systemPrompt: opts.prompt || "",
      model,
    });
    state.agents.push(agent);
  }

  renderTerminals();
  renderNodes();
  setStatus(`${isAgent ? "agente" : "terminal"} ${name} criado`, "saved");
  return node;
}

ntEl("terminal-create-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!state.activeId) return;
  if (ntEditNodeId) {
    try {
      await saveEditedNode();
      closeTerminalModal();
    } catch (err) {
      setStatus("erro ao salvar (" + (err.code || "?") + ")", "error");
    }
    return;
  }
  const preset = state.selectedPreset || "none";
  const shellSel = ntEl("terminal-shell-select")?.value;
  const envSel = ntEl("terminal-env-select")?.value || "local";
  const inWsl = envSel.startsWith("wsl:");
  try {
    await createTerminalNode({
      preset,
      shell: inWsl ? "wsl" : shellSel === "cmd" ? "cmd" : "powershell",
      distro: inWsl ? envSel.slice(4) : undefined,
      name: ntEl("terminal-name-input").value.trim(),
      command: ntEl("terminal-init-cmd-input").value.trim(),
      cwd: ntEl("terminal-cwd-input").value.trim(),
      isCoordinator: ntEl("terminal-coordinator-checkbox").checked,
      monitorActivity: ntEl("terminal-monitor-checkbox").checked,
      color: ntEl("terminal-color-input")?.value || undefined,
      icon: document.querySelector(".icon-cell.active")?.dataset.icon || "",
      theme: document.querySelector(".theme-card.active")?.dataset.theme || "system",
      themeCustom: { bg: ntEl("theme-custom-bg").value, fg: ntEl("theme-custom-fg").value },
      startInChat: ntEl("chat-start").checked,
      chatFont: ntEl("chat-font").value,
      chatFontSize: ntEl("chat-size").value,
      // Papel personalizado não está no enum do protocolo: vira "assistant" com as instruções do usuário.
      // escolher uma responsabilidade faz do nó um agente, mesmo num terminal comum
      ...(ntRole ? { isAgent: true } : {}),
      role: ntRole && !ntRole.custom ? ntRole.id : "assistant",
      roleName: ntRole?.name,
      prompt: ntRole?.systemPrompt || "",
      clickPos: ntEl("terminal-create-modal")?._clickPos,
      ...(ntEl("terminal-create-modal")?._drawRect
        ? { world: { x: ntEl("terminal-create-modal")._drawRect.x, y: ntEl("terminal-create-modal")._drawRect.y }, w: ntEl("terminal-create-modal")._drawRect.w, h: ntEl("terminal-create-modal")._drawRect.h, exact: true }
        : {}),
    });
    closeTerminalModal();
    ntEl("terminal-create-form")?.reset();
  } catch (err) {
    setStatus("erro ao criar terminal (" + (err.code || "?") + ")", "error");
    // o teto de terminais é uma decisão do daemon: o usuário precisa saber o que fazer, não ver só o código
    if (err.code === "LIMIT_EXCEEDED") showToast(`Limite de terminais atingido (${err.message}). Feche algum que não está usando e tente de novo.`, "error", 7000);
    else showToast(`Não consegui criar o terminal: ${err.message || err.code}`, "error", 5000);
  }
});

// ====================================================
// Floating Context Menu (Right Click)
// ====================================================
const ctxMenu = document.getElementById("context-menu");
let ctxTargetNodeId = null;
let ctxClickPos = { x: 0, y: 0 };

// ====================================================
// Partituras: arranjos salvos do canvas (nós + responsabilidades + conexões)
// ====================================================
let partituras = [];

function selectedIdsForPartitura() {
  const ids = new Set(state.selectedNodeIds || []);
  if (state.selectedNodeId) ids.add(state.selectedNodeId);
  return [...ids].filter((id) => state.nodes.some((n) => n.id === id));
}

/** Estado vivo (terminalId, ids) não vai para a partitura: terminais são recriados ao adicionar. */
function buildPartituraData(ids) {
  const nodes = ids.map((id) => state.nodes.find((n) => n.id === id)).filter(Boolean);
  const index = new Map(nodes.map((n, i) => [n.id, i]));
  return {
    nodes: nodes.map((n) => {
      const payload = JSON.parse(JSON.stringify(n.payload || {}));
      delete payload.terminalId;
      return { kind: n.kind, x: n.x, y: n.y, w: n.w, h: n.h, payload };
    }),
    connections: state.connections
      .filter((c) => index.has(c.from) && index.has(c.to))
      .map((c) => ({ from: index.get(c.from), to: index.get(c.to), kind: c.kind, directed: Boolean(c.directed) })),
  };
}

function askPartituraName({ title, sub, initial = "" }) {
  return new Promise((resolve) => {
    const modal = document.getElementById("partitura-name-modal");
    const input = document.getElementById("pt-name-input");
    document.getElementById("pt-name-title").textContent = title;
    document.getElementById("pt-name-sub").textContent = sub;
    input.value = initial;
    modal.hidden = false;
    input.focus();
    input.select();
    const done = (value) => {
      modal.hidden = true;
      form.removeEventListener("submit", onSubmit);
      cancel.removeEventListener("click", onCancel);
      resolve(value);
    };
    const form = document.getElementById("partitura-name-form");
    const cancel = document.getElementById("pt-name-cancel");
    const onSubmit = (e) => {
      e.preventDefault();
      const v = input.value.trim();
      if (v) done(v);
    };
    const onCancel = () => done(null);
    form.addEventListener("submit", onSubmit);
    cancel.addEventListener("click", onCancel);
  });
}

async function loadPartituras() {
  try {
    partituras = await call("partitura.list", {});
  } catch {
    partituras = [];
  }
  renderPartiturasPanel();
}

function renderPartiturasPanel() {
  const list = document.getElementById("pt-list");
  const empty = document.getElementById("pt-empty");
  if (!list || !empty) return;
  list.replaceChildren();
  empty.hidden = partituras.length > 0;
  for (const p of partituras) {
    const row = document.createElement("div");
    row.className = "pt-row";
    row.dataset.id = p.id;
    const info = document.createElement("div");
    info.className = "pt-row-info";
    const name = document.createElement("strong");
    name.textContent = p.name;
    const meta = document.createElement("small");
    const agents = p.data.nodes.filter((n) => n.kind === "agent").length;
    meta.textContent = `${p.data.nodes.length} elemento(s) · ${agents} agente(s) · ${p.data.connections.length} conexão(ões)`;
    info.append(name, meta);
    const add = document.createElement("button");
    add.type = "button";
    add.className = "pt-btn pt-add";
    add.textContent = "Adicionar ao canvas";
    add.addEventListener("click", () => void applyPartitura(p));
    const exp = document.createElement("button");
    exp.type = "button";
    exp.className = "pt-btn pt-export";
    exp.textContent = "Exportar";
    exp.title = "Salvar como arquivo para compartilhar";
    exp.addEventListener("click", () => exportPartitura(p));
    const del = document.createElement("button");
    del.type = "button";
    del.className = "pt-btn pt-del";
    del.textContent = "Apagar";
    del.addEventListener("click", async () => {
      try {
        await call("partitura.delete", { id: p.id });
        await loadPartituras();
      } catch (err) {
        setStatus("erro ao apagar arranjo (" + (err.code || "?") + ")", "error");
      }
    });
    row.append(info, add, exp, del);
    list.appendChild(row);
  }
}

const PARTITURA_FILE_FORMAT = "calixto.arranjo";
const PARTITURA_LEGACY_FORMATS = ["calixto.partitura"]; // arquivos exportados antes da troca de nome continuam abrindo

/** Arquivo compartilhável: só o arranjo (sem ids, sem terminais em execução). */
function exportPartitura(p) {
  const file = { format: PARTITURA_FILE_FORMAT, version: 1, name: p.name, data: p.data };
  const blob = new Blob([JSON.stringify(file, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${p.name.replace(/[^\p{L}\p{N}._-]+/gu, "_").slice(0, 60) || "arranjo"}.arranjo.json`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

async function importPartituraFile(file) {
  try {
    if (file.size > 600 * 1024) throw new Error("arquivo grande demais");
    const parsed = JSON.parse(await file.text());
    if (![PARTITURA_FILE_FORMAT, ...PARTITURA_LEGACY_FORMATS].includes(parsed?.format) || typeof parsed.name !== "string" || !parsed.data) throw new Error("não é um arquivo de arranjo");
    // o daemon valida o formato inteiro (tipos, limites e índices das conexões)
    await call("partitura.create", { name: parsed.name, data: parsed.data });
    await loadPartituras();
    showToast(`Arranjo "${parsed.name}" importado`, "success");
  } catch (err) {
    showToast("Não foi possível importar: " + (err.message || err.code || "arquivo inválido"), "error");
  }
}

async function openPartiturasPanel() {
  document.getElementById("partituras-panel").hidden = false;
  await loadPartituras();
}

async function createPartituraFromSelection() {
  const ids = selectedIdsForPartitura();
  if (ids.length === 0) return;
  const name = await askPartituraName({ title: "Novo Arranjo", sub: `${ids.length} elemento(s) selecionado(s)` });
  if (!name) return;
  try {
    await call("partitura.create", { name, data: buildPartituraData(ids) });
    showToast(`Arranjo "${name}" salvo`, "success");
    if (!document.getElementById("partituras-panel").hidden) await loadPartituras();
  } catch (err) {
    setStatus("erro ao salvar arranjo (" + (err.code || "?") + ")", "error");
  }
}

async function updatePartituraFromSelection(p) {
  const ids = selectedIdsForPartitura();
  if (ids.length === 0) return;
  try {
    await call("partitura.update", { id: p.id, data: buildPartituraData(ids) });
    showToast(`Arranjo "${p.name}" atualizado`, "success");
    if (!document.getElementById("partituras-panel").hidden) await loadPartituras();
  } catch (err) {
    setStatus("erro ao atualizar arranjo (" + (err.code || "?") + ")", "error");
  }
}

/** Recria os elementos no workspace ativo, preservando o desenho relativo, e religa as conexões. */
async function applyPartitura(p) {
  // Uma partitura (principalmente a importada de um arquivo) pode mandar abrir terminais com comandos: o usuário confere antes.
  const commands = p.data.nodes
    .filter((n) => (n.kind === "terminal" || n.kind === "agent") && typeof n.payload?.command === "string" && n.payload.command.trim())
    .map((n) => `• ${n.payload.name || n.kind}: ${n.payload.command.trim().slice(0, 200)}`);
  if (commands.length === 0) {
    await runPartitura(p);
    return;
  }
  showConfirmModal(
    "Executar os comandos deste arranjo?",
    ["Ao adicionar, estes comandos serão digitados em terminais novos:", ...commands].join(String.fromCharCode(10)),
    () => void runPartitura(p),
    "Adicionar e executar",
  );
}

async function runPartitura(p) {
  if (!state.activeId) {
    showToast("Abra um espaço de trabalho para adicionar o arranjo", "error");
    return;
  }
  const specs = p.data.nodes;
  const minX = Math.min(...specs.map((n) => n.x));
  const minY = Math.min(...specs.map((n) => n.y));
  const maxX = Math.max(...specs.map((n) => n.x + n.w));
  const maxY = Math.max(...specs.map((n) => n.y + n.h));
  const { x, y, zoom } = state.camera;
  const originX = x + els.viewport.clientWidth / 2 / zoom - (maxX - minX) / 2;
  const originY = y + els.viewport.clientHeight / 2 / zoom - (maxY - minY) / 2;
  const created = [];
  try {
    captureSnapshot("adicionar arranjo");
    for (const spec of specs) {
      const world = { x: originX + (spec.x - minX), y: originY + (spec.y - minY) };
      const pl = spec.payload || {};
      let node;
      if (spec.kind === "terminal" || spec.kind === "agent") {
        node = await createTerminalNode({
          preset: pl.preset || "shell",
          isAgent: spec.kind === "agent",
          shell: pl.shell,
          distro: pl.distro,
          name: pl.name,
          command: pl.command,
          cwd: pl.cwd,
          color: pl.color,
          icon: pl.icon,
          theme: pl.theme,
          themeCustom: pl.themeCustom,
          viewMode: pl.viewMode,
          startInChat: pl.startInChat,
          chatFont: pl.chatFont,
          chatFontSize: pl.chatFontSize,
          monitorActivity: pl.monitorActivity,
          isManager: pl.isManager,
          role: pl.role,
          roleName: pl.roleName,
          model: pl.model,
          prompt: pl.prompt,
          w: spec.w,
          h: spec.h,
          world,
        });
      } else {
        node = await call("node.add", { workspaceId: state.activeId, kind: spec.kind, x: Math.round(world.x), y: Math.round(world.y), w: spec.w, h: spec.h, payload: pl });
        state.nodes.push(node);
      }
      created.push(node);
    }
    for (const c of p.data.connections) {
      const from = created[c.from];
      const to = created[c.to];
      if (!from || !to) continue;
      try {
        await call("connection.create", { workspaceId: state.activeId, from: from.id, to: to.id, kind: c.kind, directed: c.directed });
      } catch {
        // conexão recusada (ciclo, por exemplo): o resto do arranjo continua
      }
    }
    await reloadCanvasData();
    showToast(`Arranjo "${p.name}" adicionado`, "success");
  } catch (err) {
    setStatus("erro ao adicionar arranjo (" + (err.code || "?") + ")", "error");
  }
}

document.getElementById("btn-partituras")?.addEventListener("click", () => void openPartiturasPanel());
document.getElementById("pt-import")?.addEventListener("click", () => document.getElementById("pt-import-file").click());
document.getElementById("pt-import-file")?.addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  e.target.value = "";
  if (file) await importPartituraFile(file);
});
document.getElementById("pt-close")?.addEventListener("click", () => {
  document.getElementById("partituras-panel").hidden = true;
});

const QUICK_TERMINALS = [
  ["claude", "Claude Code"],
  ["codex", "Codex"],
  ["antigravity", "Antigravity"],
  ["opencode", "OpenCode"],
  ["shell", "Shell"],
];

function ctxWorldPoint() {
  const { x, y, zoom } = state.camera;
  const vpRect = els.viewport.getBoundingClientRect();
  return { x: x + (ctxClickPos.x - vpRect.left) / zoom, y: y + (ctxClickPos.y - vpRect.top) / zoom };
}

/** Copia o que dá para recriar: terminais viram um terminal NOVO ao colar (nunca dividem o processo). */
function copyNode(node) {
  state.nodeClipboard = { kind: node.kind, w: node.w, h: node.h, payload: JSON.parse(JSON.stringify(node.payload || {})) };
  showToast("Elemento copiado", "success");
}

async function pasteNodeAt(world) {
  const clip = state.nodeClipboard;
  if (!clip || !state.activeId) return;
  try {
    if (clip.kind === "terminal" || clip.kind === "agent") {
      const p = clip.payload;
      await createTerminalNode({
        preset: p.preset || "shell",
        isAgent: clip.kind === "agent",
        shell: p.shell,
        distro: p.distro,
        name: p.name,
        command: p.command,
        cwd: p.cwd,
        color: p.color,
        icon: p.icon,
        theme: p.theme,
        themeCustom: p.themeCustom,
        viewMode: p.viewMode,
        startInChat: p.startInChat,
        chatFont: p.chatFont,
        chatFontSize: p.chatFontSize,
        monitorActivity: p.monitorActivity,
        isManager: p.isManager,
        role: p.role,
        roleName: p.roleName,
        model: p.model,
        prompt: p.prompt,
        w: clip.w,
        h: clip.h,
        world,
      });
      return;
    }
    captureSnapshot("colar elemento");
    const node = await call("node.add", { workspaceId: state.activeId, kind: clip.kind, x: Math.round(world.x), y: Math.round(world.y), w: clip.w, h: clip.h, payload: clip.payload });
    state.nodes.push(node);
    renderNodes();
  } catch (err) {
    setStatus("erro ao colar (" + (err.code || "?") + ")", "error");
  }
}

async function setNodePayload(node, patch, label) {
  captureSnapshot(label);
  const payload = { ...(node.payload || {}), ...patch };
  const updated = await call("node.update", { workspaceId: state.activeId, nodeId: node.id, patch: { payload } });
  Object.assign(node, updated);
  renderNodes();
}

const NEW_DEFAULTS_KEY = "calixto_new_element_defaults";

function loadNewDefaults() {
  try {
    const raw = JSON.parse(localStorage.getItem(NEW_DEFAULTS_KEY) || "null");
    return raw && typeof raw === "object" ? raw : null;
  } catch {
    return null;
  }
}

function saveNewDefaults(value) {
  try {
    if (value) localStorage.setItem(NEW_DEFAULTS_KEY, JSON.stringify(value));
    else localStorage.removeItem(NEW_DEFAULTS_KEY);
  } catch {
    // sem armazenamento: o padrão vale só até recarregar
  }
}

function partituraMenuItem() {
  const hasSel = selectedIdsForPartitura().length > 0;
  return {
    label: "Arranjos",
    icon: "📖",
    submenu: [
      { label: "Criar Nova…", icon: "+", disabled: !hasSel, action: () => createPartituraFromSelection() },
      {
        label: "Atualizar Existente…",
        icon: "↻",
        disabled: !hasSel || partituras.length === 0,
        submenu: partituras.map((p) => ({ label: p.name, action: () => updatePartituraFromSelection(p) })),
      },
      { sep: true },
      { label: "Abrir Arranjos", icon: "📖", action: () => openPartiturasPanel() },
    ],
  };
}

function buildContextItems(node) {
  const world = ctxWorldPoint();
  const hasClip = Boolean(state.nodeClipboard);
  const isTerm = node && (node.kind === "terminal" || node.kind === "agent");
  const add = {
    label: "Adicionar",
    icon: "+",
    submenu: [
      {
        label: "Agente…",
        icon: "🤖",
        action: () => {
          openTerminalModal(ctxClickPos, "none");
          ntShowTab("agent"); // já abre na aba onde se escolhe ou cria a responsabilidade
        },
      },
      {
        label: "Terminal",
        icon: ">_",
        submenu: [
          { label: "Novo Terminal…", action: () => openTerminalModal(ctxClickPos, "none") },
          { sep: true },
          ...QUICK_TERMINALS.map(([preset, label]) => ({
            label,
            action: async () => {
              const cfg = PRESET_CONFIGS[preset];
              try {
                await createTerminalNode({ preset, name: cfg.name, command: cfg.command, world });
              } catch (err) {
                setStatus("erro ao criar terminal (" + (err.code || "?") + ")", "error");
              }
            },
          })),
        ],
      },
      { label: "Nota", icon: "📝", action: () => addNoteAt(world.x, world.y) },
      { label: "Árvore de Arquivos", icon: "📁", action: () => addFileTree(world.x, world.y) },
      { label: "Portal", icon: "🌐", action: () => addPortal(world.x, world.y) },
      { label: "Texto", icon: "T", action: () => addTextNode(world.x, world.y) },
    ],
  };
  const selectAll = { label: "Selecionar Tudo", icon: "☑", action: () => { state.selectedNodeIds = new Set(state.nodes.map((n) => n.id)); renderNodes(); } };
  if (!node) {
    return [
      add,
      { label: "Colar", icon: "📋", disabled: !hasClip, action: () => pasteNodeAt(world) },
      { sep: true },
      partituraMenuItem(),
      selectAll,
      { label: "Centralizar Câmera", icon: "🎯", action: () => { state.camera = { x: 0, y: 0, zoom: 1 }; renderCamera(); scheduleSave(); } },
    ];
  }
  const locked = Boolean(node.payload?.locked);
  return [
    { label: "Copiar Elemento", icon: "⧉", action: () => copyNode(node) },
    { label: "Colar", icon: "📋", disabled: !hasClip, action: () => pasteNodeAt(world) },
    selectAll,
    { sep: true },
    { label: "Renomear", icon: "✎", disabled: !isTerm, action: () => startInlineRename(node.id) },
    { label: "Editar…", icon: "⚙", disabled: !isTerm, action: () => openEditNodeModal(node.id) },
    ...(isTerm ? [{ label: "Responsabilidade…", icon: "🎯", action: () => void openEditNodeModal(node.id).then(() => ntShowTab("agent")) }] : []),
    ...(isTerm
      ? [{ label: "Monitorar Atividade", checked: node.payload?.monitorActivity !== false && Boolean(node.payload?.monitorActivity), action: () => setNodePayload(node, { monitorActivity: !node.payload?.monitorActivity }, "monitorar atividade") }]
      : []),
    { sep: true },
    ...(isTerm
      ? [
          { label: node.payload?.viewMode === "chat" ? "Mostrar como Terminal" : "Mostrar como Chat", icon: "💬", action: () => setNodePayload(node, { viewMode: node.payload?.viewMode === "chat" ? "terminal" : "chat" }, "alternar visão") },
          { label: node.payload?.blurred ? "Focar" : "Desfocar", icon: "◌", action: () => setNodePayload(node, { blurred: !node.payload?.blurred }, "desfocar") },
          { label: "Recarregar", icon: "↻", action: () => restartTerminalNode(node) },
          { label: "Descarregar", icon: "☾", disabled: Boolean(node.payload?.unloaded), action: () => unloadTerminalNode(node) },
          { sep: true },
        ]
      : []),
    { label: "Conectar a…", icon: "🔗", action: () => {
      state.connectingSourceId = node.id;
      document.querySelector('.canvas-card[data-id="' + node.id + '"] .node-anchor-out')?.classList.add("connecting-source");
      setStatus("Clique em outro nó para conectar", "saving");
    } },
    { label: "Minimizar / Expandir", icon: "↕", action: () => document.querySelector('.canvas-card[data-id="' + node.id + '"]')?.classList.toggle("folded") },
    ...(isTerm ? [{ label: node.payload?.isManager ? "Remover modo coordenador" : "Tornar coordenador", icon: "👑", action: () => setNodePayload(node, { isManager: !node.payload?.isManager }, "modo coordenador") }] : []),
    { sep: true },
    ...(isTerm
      ? [{
          label: "Padrões para Novos Elementos",
          icon: "⚙",
          submenu: [
            {
              label: "Usar a aparência deste elemento",
              action: () => {
                const p = node.payload || {};
                saveNewDefaults({ color: p.color, icon: p.icon, theme: p.theme, themeCustom: p.themeCustom });
                showToast("Novos terminais usarão esta aparência", "success");
              },
            },
            { label: "Restaurar padrão de fábrica", disabled: !loadNewDefaults(), action: () => { saveNewDefaults(null); showToast("Padrão de fábrica restaurado", "success"); } },
          ],
        }]
      : []),
    { label: "Duplicar", icon: "⧉", action: () => duplicateNode(node.id) },
    { label: locked ? "Desbloquear" : "Bloquear", icon: locked ? "🔓" : "🔒", action: () => setNodePayload(node, { locked: !locked }, locked ? "desbloquear" : "bloquear") },
    { sep: true },
    partituraMenuItem(),
    { sep: true },
    { label: "Apagar", icon: "🗑", danger: true, disabled: locked, action: async () => { captureSnapshot("exclusão de nó"); await deleteNodeAndTerminal(node.id); } },
  ];
}

function renderContextItems(items, container) {
  for (const it of items) {
    if (it.sep) {
      const sep = document.createElement("div");
      sep.className = "ctx-separator";
      container.appendChild(sep);
      continue;
    }
    const wrap = document.createElement("div");
    wrap.className = "ctx-sub-wrap";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ctx-item" + (it.danger ? " danger" : "") + (it.submenu ? " has-sub" : "");
    btn.disabled = Boolean(it.disabled);
    const mark = document.createElement("span");
    mark.className = "ctx-mark";
    mark.textContent = it.checked ? "✓" : it.icon || "";
    const label = document.createElement("span");
    label.textContent = it.label;
    btn.append(mark, label);
    wrap.appendChild(btn);
    if (it.submenu) {
      const sub = document.createElement("div");
      sub.className = "ctx-submenu";
      renderContextItems(it.submenu, sub);
      wrap.appendChild(sub);
      btn.addEventListener("click", (e) => e.stopPropagation());
    } else {
      btn.addEventListener("click", () => {
        hideContextMenu();
        void it.action?.();
      });
    }
    container.appendChild(wrap);
  }
}

function showContextMenu(e) {
  e.preventDefault();
  const card = e.target.closest(".canvas-card");
  ctxTargetNodeId = card?.dataset?.id || null;
  ctxClickPos = { x: e.clientX, y: e.clientY };
  if (!ctxMenu) return;

  ctxMenu.replaceChildren();
  void loadPartituras();
  const node = ctxTargetNodeId ? state.nodes.find((n) => n.id === ctxTargetNodeId) : null;
  renderContextItems(buildContextItems(node || null), ctxMenu);
  ctxMenu.style.left = e.clientX + "px";
  ctxMenu.style.top = e.clientY + "px";
  ctxMenu.hidden = false;

  requestAnimationFrame(() => {
    const r = ctxMenu.getBoundingClientRect();
    if (r.right > window.innerWidth) ctxMenu.style.left = (e.clientX - r.width) + "px";
    if (r.bottom > window.innerHeight) ctxMenu.style.top = Math.max(0, e.clientY - r.height) + "px";
    // submenus abrem para a esquerda quando não cabem à direita
    if (r.right + 190 > window.innerWidth) ctxMenu.classList.add("flip-sub");
    else ctxMenu.classList.remove("flip-sub");
  });
}

function hideContextMenu() {
  if (ctxMenu) ctxMenu.hidden = true;
}

els.viewport?.addEventListener("contextmenu", showContextMenu);
document.addEventListener("click", hideContextMenu);

async function duplicateNode(nodeId) {
  if (!state.activeId) return;
  const node = state.nodes.find((n) => n.id === nodeId);
  if (!node) return;
  const saved = state.nodeClipboard;
  state.nodeClipboard = { kind: node.kind, w: node.w, h: node.h, payload: JSON.parse(JSON.stringify(node.payload || {})) };
  try {
    await pasteNodeAt({ x: node.x + 50, y: node.y + 50 });
  } finally {
    state.nodeClipboard = saved;
  }
}

async function addNoteAt(wx, wy) {
  if (!state.activeId) return;
  try {
    captureSnapshot("nova nota");
    const node = await call("node.add", {
      workspaceId: state.activeId,
      kind: "note",
      x: Math.round(wx),
      y: Math.round(wy),
      w: 220,
      h: 160,
      payload: { text: "Nota " + (state.nodes.length + 1), style: "normal" },
    });
    state.nodes.push(node);
    renderNodes();
  } catch (err) {
    setStatus("erro ao criar nota", "error");
  }
}

// ====================================================
// Global Keyboard Shortcuts
// ====================================================
document.addEventListener("keydown", async (e) => {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
  if (document.getElementById("terminal-create-modal")?.hidden === false) return;

  // Undo (Ctrl+Z)
  if ((e.ctrlKey || e.metaKey) && e.key === "z" && !e.shiftKey) {
    e.preventDefault();
    if (state.undoStack.length > 0) {
      const snap = state.undoStack.pop();
      state.redoStack.push({
        description: snap.description,
        nodes: JSON.stringify(state.nodes),
        connections: JSON.stringify(state.connections),
      });
      await applySnapshot(snap);
      showUndoIndicator("Desfez: " + snap.description);
    }
  }

  // Redo (Ctrl+Y ou Ctrl+Shift+Z)
  if ((e.ctrlKey || e.metaKey) && (e.key === "y" || (e.key === "z" && e.shiftKey))) {
    e.preventDefault();
    if (state.redoStack.length > 0) {
      const snap = state.redoStack.pop();
      state.undoStack.push({
        description: "refazer",
        nodes: JSON.stringify(state.nodes),
        connections: JSON.stringify(state.connections),
      });
      await applySnapshot(snap);
      showUndoIndicator("Refez: " + snap.description);
    }
  }

  // Delete selecionados
  if (e.key === "Delete" || e.key === "Backspace") {
    const count = state.selectedNodeIds.size || (state.selectedNodeId ? 1 : 0);
    if (count > 0) {
      const run = async () => {
        if (state.selectedNodeIds.size > 0) {
          captureSnapshot("exclusão múltipla de nós");
          const ids = Array.from(state.selectedNodeIds);
          state.selectedNodeIds.clear();
          for (const id of ids) {
            await deleteNodeAndTerminal(id);
          }
        } else if (state.selectedNodeId) {
          captureSnapshot("exclusão de nó");
          await deleteNodeAndTerminal(state.selectedNodeId);
        }
      };
      if (settings.confirmDeleteNodes) {
        showConfirmModal("Excluir " + (count === 1 ? "o nó selecionado" : `${count} nós`), "Terminais abertos serão encerrados. Dá para desfazer com Ctrl+Z.", () => void run(), "Excluir");
      } else {
        await run();
      }
    }
  }

  // Esc recolhe um portal expandido
  if (e.key === "Escape") {
    const open = state.nodes.find((n) => n._expanded && n.payload?.type === "portal");
    const openCard = open && document.querySelector(`.canvas-card[data-id="${open.id}"]`);
    if (open && openCard && !document.querySelector(".modal-overlay:not([hidden])")) void togglePortalExpansion(open, openCard);
  }

  // Cancelar seleção / fechar / sair do modo conexão
  if (e.key === "Escape") {
    state.selectedNodeId = null;
    state.selectedNodeIds.clear();
    state.connectingSourceId = null;
    document.body.classList.remove("connection-mode");
    document.getElementById("toolbar-connect-mode")?.classList.remove("connection-active");
    for (const c of document.querySelectorAll(".canvas-card")) c.classList.remove("selected", "multi-selected", "can-connect-target");
    for (const a of document.querySelectorAll(".node-anchor")) a.classList.remove("connecting-source");
    hideContextMenu();
  }

  // Selecionar todos (Ctrl+A)
  if ((e.ctrlKey || e.metaKey) && e.key === "a") {
    e.preventDefault();
    state.selectedNodeIds = new Set(state.nodes.map((n) => n.id));
    renderNodes();
  }

  // T = Novo Terminal
  if (e.key === "t" && !e.ctrlKey && !e.metaKey) openTerminalModal(null, "none");
  // N = Nova Nota
  if (e.key === "n" && !e.ctrlKey && !e.metaKey) addNote();
  // L = Modo Conexão
  if (e.key === "l" && !e.ctrlKey && !e.metaKey && !e.target.closest("input, textarea")) toggleConnectMode();
});

// ====================================================
// Theme & Color Scheme Engine
// ====================================================
const themeSelect = document.getElementById("theme-scheme-select");
if (themeSelect) {
  const stored = localStorage.getItem("calixto_color_scheme");
  // valor guardado que não existe mais na lista (versões antigas) volta ao esquema padrão
  const savedScheme = [...themeSelect.options].some((o) => o.value === stored) ? stored : "calixto";
  themeSelect.value = savedScheme;
  applyColorScheme(savedScheme);

  themeSelect.addEventListener("change", () => {
    const scheme = themeSelect.value;
    applyColorScheme(scheme);
    localStorage.setItem("calixto_color_scheme", scheme);
  });
}

function applyColorScheme(scheme) {
  document.documentElement.setAttribute("data-color-scheme", scheme);
  if (scheme === "catppuccin-latte") {
    document.documentElement.setAttribute("data-theme", "light");
  } else {
    document.documentElement.setAttribute("data-theme", "dark");
  }
}



// Foco ao passar o cursor (opcional): o terminal sob o ponteiro recebe o teclado sem clique.
(els.nodesContainer || els.world)?.addEventListener("mouseover", (e) => {
  if (!settings.focusOnHover) return;
  const card = e.target.closest?.(".canvas-card");
  const termId = card?.querySelector(".canvas-terminal-xterm-wrap")?.dataset.terminalId;
  const entry = termId ? state.xtermMap?.get(termId) : null;
  if (!entry?.term) return;
  const active = document.activeElement;
  if (active && active !== document.body && !active.closest?.(".xterm")) return; // não rouba o foco de um campo de texto
  entry.term.focus();
});
applyAppearanceSettings();

// ====================================================
// Janela de Configurações
// ====================================================
const settingsModal = document.getElementById("settings-modal");

function syncSettingsForm() {
  document.getElementById("set-term-font").value = String(settings.terminalFontSize);
  document.getElementById("set-term-cursor").value = settings.terminalCursor;
  document.getElementById("set-term-blink").checked = settings.terminalCursorBlink;
  document.getElementById("set-term-gpu").checked = settings.terminalGpu;
  const sb = document.getElementById("set-term-scrollback");
  if (![...sb.options].some((o) => o.value === String(settings.terminalScrollback))) {
    sb.add(new Option(tr("{n} linhas", { n: uiNumber(settings.terminalScrollback) }), String(settings.terminalScrollback)));
  }
  sb.value = String(settings.terminalScrollback);
  document.getElementById("set-default-shell").value = settings.defaultShell;
  document.getElementById("set-rope").checked = settings.ropePhysics;
  document.getElementById("set-notify").checked = settings.systemNotifications;
  document.getElementById("set-canvas-bg").value = settings.canvasBackground;
  document.getElementById("set-selection").value = settings.selectionStyle;
  document.getElementById("set-focus-hover").checked = settings.focusOnHover;
  document.getElementById("set-confirm-delete").checked = settings.confirmDeleteNodes;
  document.getElementById("set-hand").checked = settings.handCursor;
  document.getElementById("set-term-theme").value = settings.terminalTheme;
  document.getElementById("set-term-family").value = settings.terminalFontFamily;
  document.getElementById("set-term-letter").value = String(settings.terminalLetterSpacing);
  document.getElementById("set-term-line").value = String(settings.terminalLineHeight);
  document.getElementById("set-restore").checked = settings.restoreAgentSessions;
  document.getElementById("set-wsl").checked = settings.enableWsl;
  document.getElementById("set-show-usage").checked = settings.showUsage;
}

function formatBytes(n) {
  return fmtBytes(uiTag(), n);
}

/** Aba Dados: tamanho aproximado de cada projeto, vindo do daemon (workspace.storageUsage). */
// ----------------------------------------------------
// Aba Skills: só as skills que o usuário adicionou (nada vem pronto)
// ----------------------------------------------------
const USER_SKILLS_KEY = "calixto_user_skills";

function loadUserSkills() {
  try {
    const raw = JSON.parse(localStorage.getItem(USER_SKILLS_KEY) || "[]");
    return Array.isArray(raw) ? raw.filter((x) => x && typeof x.name === "string" && typeof x.source === "string") : [];
  } catch {
    return [];
  }
}

function saveUserSkills(list) {
  try {
    localStorage.setItem(USER_SKILLS_KEY, JSON.stringify(list));
  } catch {
    // sem armazenamento: a lista vale só nesta sessão
  }
}

const errorText = (error) => error?.message || error?.code || "erro desconhecido";

async function addUserSkill() {
  let picked;
  try {
    picked = await api.pickDirectory("");
  } catch {
    return;
  }
  if (!picked?.path) return;
  try {
    const info = await call("skills.inspect", { source: picked.path });
    const list = loadUserSkills().filter((x) => x.name !== info.name);
    list.push({ name: info.name, description: info.description, source: picked.path });
    saveUserSkills(list);
    showToast(`Skill “${info.name}” adicionada`, "success");
  } catch (error) {
    showToast(`Não deu para adicionar: ${errorText(error)}`, "error");
  }
  await renderSkills();
}

async function removeUserSkill(skill, status) {
  for (const t of status) {
    if (t.skills.some((x) => x.name === skill.name && x.managed)) {
      await call("skills.remove", { name: skill.name, target: t.id }).catch(() => {});
    }
  }
  saveUserSkills(loadUserSkills().filter((x) => x.name !== skill.name));
  await renderSkills();
}

async function renderSkills() {
  const box = document.getElementById("settings-skills");
  if (!box) return;
  let status;
  try {
    status = await call("skills.status", {});
  } catch {
    box.textContent = "Não foi possível ler as pastas de skills.";
    return;
  }
  // Lista = as adicionadas aqui + as que o Calixto instalou antes (a marca guarda a pasta de origem).
  const byName = new Map(loadUserSkills().map((x) => [x.name, { ...x }]));
  for (const t of status) {
    for (const sk of t.skills) {
      if (sk.managed && !byName.has(sk.name)) byName.set(sk.name, { name: sk.name, description: "", source: sk.source ?? "" });
    }
  }
  box.replaceChildren();
  if (byName.size === 0) {
    const empty = document.createElement("div");
    empty.className = "skills-empty";
    empty.textContent = "Nenhuma skill adicionada ainda. Use “Adicionar skill…” e escolha uma pasta com um SKILL.md.";
    box.append(empty);
    return;
  }
  for (const skill of [...byName.values()].sort((a, b) => a.name.localeCompare(b.name))) {
    const card = document.createElement("div");
    card.className = "skill-card";
    card.dataset.skill = skill.name;
    const head = document.createElement("div");
    head.className = "skill-head";
    const title = document.createElement("div");
    title.className = "settings-text";
    const name = document.createElement("strong");
    name.textContent = skill.name;
    title.append(name);
    if (skill.description) {
      const desc = document.createElement("small");
      desc.textContent = skill.description;
      title.append(desc);
    }
    if (skill.source) {
      const src = document.createElement("small");
      src.className = "mono";
      src.textContent = skill.source;
      title.append(src);
    }
    const del = document.createElement("button");
    del.type = "button";
    del.className = "skill-remove";
    del.title = "Remover da lista (e das ferramentas onde o Calixto a instalou)";
    del.setAttribute("aria-label", `Remover a skill ${skill.name}`);
    del.textContent = "×";
    del.addEventListener("click", () =>
      showConfirmModal(
        "Remover skill",
        `“${skill.name}” sai da lista e as cópias que o Calixto instalou nas ferramentas são apagadas. Os arquivos da pasta original ficam como estão.`,
        () => void removeUserSkill(skill, status),
        "Remover",
      ),
    );
    head.append(title, del);
    card.append(head);

    const targets = document.createElement("div");
    targets.className = "skill-targets";
    for (const t of status) {
      const found = t.skills.find((x) => x.name === skill.name);
      const foreign = Boolean(found && !found.managed);
      const label = document.createElement("label");
      label.className = "skill-target";
      label.dataset.target = t.id;
      const box2 = document.createElement("input");
      box2.type = "checkbox";
      box2.checked = Boolean(found?.managed);
      box2.disabled = foreign || !skill.source;
      box2.setAttribute("aria-label", `Instalar ${skill.name} em ${t.label}`);
      box2.addEventListener("change", async () => {
        box2.disabled = true;
        try {
          if (box2.checked) await call("skills.install", { source: skill.source, target: t.id });
          else await call("skills.remove", { name: skill.name, target: t.id });
        } catch (error) {
          showToast(`${t.label}: ${errorText(error)}`, "error");
        }
        await renderSkills();
      });
      const text = document.createElement("span");
      const strong = document.createElement("strong");
      strong.textContent = t.label;
      const sub = document.createElement("small");
      sub.textContent = foreign ? "já existe uma skill sua com esse nome (não será alterada)" : t.path;
      text.append(strong, sub);
      label.append(box2, text);
      targets.append(label);
    }
    card.append(targets);
    box.append(card);
  }
}

async function renderStorageUsage() {
  const box = document.getElementById("settings-usage");
  if (!box) return;
  box.textContent = "Calculando…";
  const rows = await Promise.all(
    state.workspaces.map(async (ws) => {
      try {
        return { ws, usage: await call("workspace.storageUsage", { workspaceId: ws.id }) };
      } catch {
        return { ws, usage: null };
      }
    }),
  );
  box.replaceChildren();
  if (rows.length === 0) {
    box.textContent = "Nenhum projeto ainda.";
    return;
  }
  let total = 0;
  for (const { ws, usage } of rows) {
    total += usage?.approxBytes ?? 0;
    const row = document.createElement("div");
    row.className = "settings-row settings-usage-row";
    const text = document.createElement("div");
    text.className = "settings-text";
    const name = document.createElement("strong");
    name.textContent = ws.name;
    const detail = document.createElement("small");
    detail.textContent = usage ? `${usage.nodes} nós · ${usage.connections} conexões · ${usage.events} eventos` : "indisponível";
    text.append(name, detail);
    const size = document.createElement("span");
    size.className = "settings-usage-size";
    size.textContent = usage ? formatBytes(usage.approxBytes) : "—";
    row.append(text, size);
    box.append(row);
  }
  const totalRow = document.createElement("div");
  totalRow.className = "settings-row settings-usage-total";
  const label = document.createElement("strong");
  label.textContent = "Total";
  const sum = document.createElement("span");
  sum.className = "settings-usage-size";
  sum.id = "settings-usage-total";
  sum.textContent = formatBytes(total);
  totalRow.append(label, sum);
  box.append(totalRow);
}

function openSettings(tab) {
  if (!settingsModal) return;
  syncSettingsForm();
  if (typeof tab === "string") showSettingsTab(tab);
  settingsModal.hidden = false;
  settingsModal.querySelector(".settings-tab.active")?.focus();
}

function closeSettings() {
  if (settingsModal) settingsModal.hidden = true;
}

function showSettingsTab(tab) {
  for (const t of document.querySelectorAll(".settings-tab")) t.classList.toggle("active", t.dataset.settingsTab === tab);
  for (const p of document.querySelectorAll(".settings-pane")) p.hidden = p.dataset.settingsPane !== tab;
  if (tab === "data") void renderStorageUsage();
  if (tab === "skills") void renderSkills();
  if (tab === "usage") {
    renderUsageCards();
    void refreshUsage();
  }
}

document.getElementById("btn-settings")?.addEventListener("click", () => openSettings());
document.getElementById("settings-close")?.addEventListener("click", closeSettings);
settingsModal?.addEventListener("click", (e) => {
  if (e.target === settingsModal) closeSettings();
});
for (const t of document.querySelectorAll(".settings-tab")) t.addEventListener("click", () => showSettingsTab(t.dataset.settingsTab));
document.getElementById("set-term-font")?.addEventListener("change", (e) => {
  updateSettings({ terminalFontSize: Number(e.target.value) });
  syncSettingsForm(); // número fora de 10–24 volta ao valor aceito
});
document.getElementById("set-term-cursor")?.addEventListener("change", (e) => updateSettings({ terminalCursor: e.target.value }));
document.getElementById("set-term-gpu")?.addEventListener("change", (e) => updateSettings({ terminalGpu: e.target.checked }));
document.getElementById("set-term-blink")?.addEventListener("change", (e) => updateSettings({ terminalCursorBlink: e.target.checked }));
document.getElementById("set-term-scrollback")?.addEventListener("change", (e) => updateSettings({ terminalScrollback: Number(e.target.value) }));
document.getElementById("set-default-shell")?.addEventListener("change", (e) => updateSettings({ defaultShell: e.target.value }));
document.getElementById("set-rope")?.addEventListener("change", (e) => updateSettings({ ropePhysics: e.target.checked }));
document.getElementById("set-notify")?.addEventListener("change", (e) => updateSettings({ systemNotifications: e.target.checked }));
document.getElementById("skills-add")?.addEventListener("click", () => void addUserSkill());
document.getElementById("set-restore")?.addEventListener("change", (e) => updateSettings({ restoreAgentSessions: e.target.checked }));
document.getElementById("set-wsl")?.addEventListener("change", (e) => {
  wslCache = null;
  updateSettings({ enableWsl: e.target.checked });
});
document.getElementById("set-show-usage")?.addEventListener("change", (e) => {
  updateSettings({ showUsage: e.target.checked });
  if (e.target.checked) void refreshUsage();
});
document.getElementById("set-canvas-bg")?.addEventListener("change", (e) => updateSettings({ canvasBackground: e.target.value }));
document.getElementById("set-selection")?.addEventListener("change", (e) => updateSettings({ selectionStyle: e.target.value }));
document.getElementById("set-focus-hover")?.addEventListener("change", (e) => updateSettings({ focusOnHover: e.target.checked }));
document.getElementById("set-confirm-delete")?.addEventListener("change", (e) => updateSettings({ confirmDeleteNodes: e.target.checked }));
document.getElementById("set-hand")?.addEventListener("change", (e) => updateSettings({ handCursor: e.target.checked }));
document.getElementById("set-term-theme")?.addEventListener("change", (e) => updateSettings({ terminalTheme: e.target.value }));
document.getElementById("set-term-family")?.addEventListener("change", (e) => updateSettings({ terminalFontFamily: e.target.value }));
document.getElementById("set-term-letter")?.addEventListener("change", (e) => {
  updateSettings({ terminalLetterSpacing: Number(e.target.value) });
  syncSettingsForm();
});
document.getElementById("set-term-line")?.addEventListener("change", (e) => updateSettings({ terminalLineHeight: Number(e.target.value) }));
// Redefinir em dois cliques: o primeiro arma o botão (vermelho, "Clique de novo"), o segundo aplica; sem confirmar em
// 4 s ele volta ao normal. Evita apagar as preferências por um clique distraído.
const resetBtn = document.getElementById("settings-reset");
let resetTimer = 0;
function disarmReset() {
  clearTimeout(resetTimer);
  if (!resetBtn) return;
  resetBtn.dataset.armed = "false";
  const label = document.getElementById("settings-reset-label");
  if (label) label.textContent = "Redefinir para o padrão";
}
resetBtn?.addEventListener("click", () => {
  if (resetBtn.dataset.armed !== "true") {
    resetBtn.dataset.armed = "true";
    document.getElementById("settings-reset-label").textContent = "Clique de novo para confirmar";
    resetTimer = setTimeout(disarmReset, 4000);
    return;
  }
  disarmReset();
  updateSettings({ ...SETTINGS_DEFAULTS });
  syncSettingsForm();
  showToast("Configurações redefinidas para o padrão", "success");
});
resetBtn?.addEventListener("blur", disarmReset);
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === ",") {
    e.preventDefault();
    openSettings();
  } else if (e.key === "Escape" && settingsModal && !settingsModal.hidden) {
    closeSettings();
  }
});

// ====================================================
// Safe Confirmation Modal for Active Terminals
// ====================================================
let confirmCallback = null;

function showConfirmModal(title, desc, onConfirm, confirmLabel) {
  const modal = document.getElementById("confirm-modal");
  const titleEl = document.getElementById("confirm-modal-title");
  const descEl = document.getElementById("confirm-modal-desc");
  if (!modal || !titleEl || !descEl) {
    if (confirm("Deseja realmente encerrar este terminal ativo?")) onConfirm();
    return;
  }
  titleEl.textContent = title;
  descEl.textContent = desc;
  const okBtn = document.getElementById("confirm-modal-confirm");
  if (okBtn) {
    okBtn.dataset.defaultLabel ??= okBtn.textContent;
    okBtn.textContent = confirmLabel || okBtn.dataset.defaultLabel;
  }
  confirmCallback = onConfirm;
  modal.hidden = false;
}

document.getElementById("confirm-modal-cancel")?.addEventListener("click", () => {
  document.getElementById("confirm-modal").hidden = true;
  confirmCallback = null;
});

document.getElementById("confirm-modal-confirm")?.addEventListener("click", () => {
  document.getElementById("confirm-modal").hidden = true;
  if (confirmCallback) {
    confirmCallback();
    confirmCallback = null;
  }
});

// ====================================================
// Presets & Roles Management Modals
// ====================================================
const prModal = document.getElementById("presets-roles-modal");
const tabPresetsBtn = document.getElementById("tab-presets-btn");
const tabRolesBtn = document.getElementById("tab-roles-btn");
const tabPresetsContent = document.getElementById("tab-presets-content");
const tabRolesContent = document.getElementById("tab-roles-content");

document.getElementById("btn-presets-roles")?.addEventListener("click", async () => {
  if (prModal) {
    prModal.hidden = false;
    await loadPresetsTab();
  }
});

document.getElementById("pr-modal-close")?.addEventListener("click", () => {
  if (prModal) prModal.hidden = true;
});

tabPresetsBtn?.addEventListener("click", () => {
  tabPresetsBtn.classList.add("active");
  tabRolesBtn?.classList.remove("active");
  if (tabPresetsContent) tabPresetsContent.hidden = false;
  if (tabRolesContent) tabRolesContent.hidden = true;
  loadPresetsTab();
});

tabRolesBtn?.addEventListener("click", () => {
  tabRolesBtn.classList.add("active");
  tabPresetsBtn?.classList.remove("active");
  if (tabRolesContent) tabRolesContent.hidden = false;
  if (tabPresetsContent) tabPresetsContent.hidden = true;
  loadRolesTab();
});

// ---- Novo preset personalizado (executável + argumentos) ----
const cpForm = document.getElementById("custom-preset-form");
const cpError = document.getElementById("cp-error");

function cpShowError(text) {
  if (!cpError) return;
  cpError.textContent = text;
  cpError.hidden = !text;
}

function openCustomPresetForm() {
  if (!cpForm) return;
  cpForm.reset();
  cpShowError("");
  cpForm.hidden = false;
  document.getElementById("cp-name")?.focus();
}

function closeCustomPresetForm() {
  if (cpForm) cpForm.hidden = true;
  cpShowError("");
}

document.getElementById("btn-new-custom-preset")?.addEventListener("click", openCustomPresetForm);
document.getElementById("cp-cancel")?.addEventListener("click", closeCustomPresetForm);
cpForm?.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const name = document.getElementById("cp-name").value.trim();
  const executable = document.getElementById("cp-exec").value.trim();
  const description = document.getElementById("cp-desc").value.trim();
  const args = document.getElementById("cp-args").value.trim().split(/\s+/).filter(Boolean);
  if (!name) return cpShowError("Informe um nome para o preset.");
  if (!executable) return cpShowError("Informe o executável (por exemplo: python).");
  const save = document.getElementById("cp-save");
  save.disabled = true;
  try {
    await call("preset.create", { name, executable, args, ...(description ? { description } : {}) });
    closeCustomPresetForm();
    await loadPresetsTab();
  } catch (err) {
    cpShowError(
      err.code === "VALIDATION"
        ? "Não foi possível salvar: " + (err.message || "dados inválidos") + "."
        : "Erro ao salvar o preset (" + (err.code ?? "?") + ").",
    );
  } finally {
    save.disabled = false;
  }
});

/** Linha de comando do preset; argumento com espaço vai entre aspas (o servidor nunca aceita aspas dentro dele). */
function presetCommandLine(p) {
  const q = (s) => (/\s/.test(s) ? '"' + s + '"' : s);
  return [p.executable, ...(p.args ?? [])].filter(Boolean).map(q).join(" ");
}

/** Cria um agente no canvas a partir de um preset do catálogo (comando real, não texto de exemplo). */
async function createAgentFromPreset(p) {
  const command = presetCommandLine(p);
  try {
    const node = await createTerminalNode({ preset: "none", isAgent: true, model: p.id, name: p.name, command });
    if (!node) {
      setStatus("abra ou crie um projeto antes de criar o agente", "error");
      return;
    }
    if (prModal) prModal.hidden = true;
    popNode(node.id);
  } catch (err) {
    setStatus("erro ao criar agente (" + (err.code ?? "?") + ")", "error");
  }
}

function prEmpty(container, text, error = false) {
  container.replaceChildren();
  const d = document.createElement("div");
  d.className = error ? "pr-empty pr-empty-error" : "pr-empty";
  d.textContent = text;
  container.append(d);
}

const PR_SWATCHES = ["#3b82f6", "#a855f7", "#10b981", "#f97316", "#ec4899", "#06b6d4", "#eab308", "#ef4444"];
const prSwatch = (name) => PR_SWATCHES[[...String(name)].reduce((a, c) => a + c.charCodeAt(0), 0) % PR_SWATCHES.length];

async function loadPresetsTab() {
  const container = document.getElementById("presets-list");
  if (!container) return;
  prEmpty(container, "Carregando catálogo…");
  try {
    const presets = await call("preset.list", {});
    container.replaceChildren();
    const summary = document.createElement("div");
    summary.className = "pr-summary";
    const search = document.createElement("input");
    search.type = "search";
    search.className = "pr-search";
    search.placeholder = "Buscar preset…";
    search.setAttribute("aria-label", "Buscar preset");
    const counter = document.createElement("span");
    counter.className = "pr-counter";
    summary.append(search, counter);
    const grid = document.createElement("div");
    grid.className = "pr-grid";
    container.append(summary, grid);

    let installed = 0;
    const cards = [];
    const paintCounter = () => {
      counter.textContent = installed + " de " + presets.length + " instalados";
    };
    paintCounter();

    for (const p of presets) {
      const card = document.createElement("article");
      card.className = "pr-card";
      card.dataset.name = (p.name + " " + (p.description ?? "") + " " + (p.executable ?? "")).toLowerCase();
      card.style.setProperty("--pr-accent", prSwatch(p.name));

      const head = document.createElement("div");
      head.className = "pr-card-head";
      const avatar = document.createElement("div");
      avatar.className = "pr-avatar";
      avatar.textContent = [...p.name][0]?.toUpperCase() ?? "?";
      const titles = document.createElement("div");
      titles.className = "pr-titles";
      const name = document.createElement("h4");
      name.className = "pr-name";
      name.textContent = p.name;
      titles.append(name);
      if (p.isCustom) {
        const chip = document.createElement("span");
        chip.className = "pr-chip";
        chip.textContent = "Personalizado";
        titles.append(chip);
      }
      head.append(avatar, titles);

      const status = document.createElement("span");
      status.className = "pr-status checking";
      status.textContent = "Verificando…";
      head.append(status);

      const desc = document.createElement("p");
      desc.className = "pr-desc";
      desc.textContent = p.description ?? "";

      const cmd = document.createElement("code");
      cmd.className = "pr-cmd";
      cmd.textContent = [p.executable, ...(p.args ?? [])].filter(Boolean).join(" ") || "comando definido por você";

      const actions = document.createElement("div");
      actions.className = "pr-actions";
      const use = document.createElement("button");
      use.type = "button";
      use.className = "pr-use";
      if (p.id === "custom") {
        // o card genérico não tem comando: o botão abre o formulário para criar um preset com o seu executável
        use.textContent = "Criar preset…";
        use.addEventListener("click", openCustomPresetForm);
      } else {
        use.textContent = "Criar agente";
        use.disabled = !p.executable;
        use.addEventListener("click", () => void createAgentFromPreset(p));
      }
      actions.append(use);
      if (p.isCustom && p.id !== "custom") {
        const del = document.createElement("button");
        del.type = "button";
        del.className = "pr-delete";
        del.textContent = "Excluir";
        del.addEventListener("click", async () => {
          if (!window.confirm('Excluir o preset "' + p.name + '"?')) return;
          try {
            await call("preset.delete", { id: p.id });
            await loadPresetsTab();
          } catch (err) {
            setStatus("erro ao excluir o preset (" + (err.code ?? "?") + ")", "error");
          }
        });
        actions.append(del);
      }

      card.append(head, desc, cmd, actions);
      grid.append(card);
      cards.push(card);

      if (p.executable) {
        call("preset.detect", { command: p.executable })
          .then((res) => {
            status.classList.remove("checking");
            if (res.available) {
              installed++;
              paintCounter();
              status.classList.add("ok");
              status.textContent = "Instalado";
              status.title = res.path || p.executable;
            } else {
              status.classList.add("missing");
              status.textContent = "Não instalado";
              status.title = "Não encontrado no PATH do Windows";
              use.title = "Instale o programa para usar este preset";
            }
          })
          .catch(() => {
            status.classList.remove("checking");
            status.textContent = "Desconhecido";
          });
      } else {
        status.classList.remove("checking");
        status.classList.add("custom");
        status.textContent = "Configurável";
      }
    }
    search.addEventListener("input", () => {
      const q = search.value.trim().toLowerCase();
      for (const c of cards) c.hidden = q !== "" && !c.dataset.name.includes(q);
    });
  } catch (err) {
    prEmpty(container, "Erro ao carregar presets: " + err.message, true);
  }
}

async function loadRolesTab() {
  const container = document.getElementById("roles-list");
  if (!container) return;
  prEmpty(container, "Carregando papéis…");
  try {
    const roles = await call("role.list", {});
    container.replaceChildren();
    if (roles.length === 0) {
      prEmpty(container, "Nenhuma responsabilidade ainda. Crie a sua na aba Agente do Novo Terminal.");
      return;
    }
    const grid = document.createElement("div");
    grid.className = "pr-grid";
    for (const r of roles) {
      const card = document.createElement("article");
      card.className = "pr-card pr-role";
      card.style.setProperty("--pr-accent", prSwatch(r.name));
      const head = document.createElement("div");
      head.className = "pr-card-head";
      const avatar = document.createElement("div");
      avatar.className = "pr-avatar";
      avatar.textContent = [...r.name][0]?.toUpperCase() ?? "?";
      const titles = document.createElement("div");
      titles.className = "pr-titles";
      const name = document.createElement("h4");
      name.className = "pr-name";
      name.textContent = r.name;
      titles.append(name);
      if (r.custom) {
        const chip = document.createElement("span");
        chip.className = "pr-chip";
        chip.textContent = "Sua";
        titles.append(chip);
      }
      head.append(avatar, titles);
      const desc = document.createElement("p");
      desc.className = "pr-desc";
      desc.textContent = r.description ?? "";
      const prompt = document.createElement("pre");
      prompt.className = "pr-prompt";
      prompt.textContent = r.systemPrompt ?? "";
      card.append(head, desc, prompt);
      grid.append(card);
    }
    container.append(grid);
  } catch (err) {
    prEmpty(container, "Erro ao carregar papéis: " + err.message, true);
  }
}

// Export role.json
document.getElementById("btn-export-role")?.addEventListener("click", async () => {
  try {
    const roles = await call("role.list", {});
    const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(roles, null, 2));
    const dl = document.createElement("a");
    dl.setAttribute("href", dataStr);
    dl.setAttribute("download", "roles.json");
    dl.click();
    setStatus("role.json exportado com sucesso", "saved");
  } catch (err) {
    setStatus("erro ao exportar papéis", "error");
  }
});

// ====================================================
// Assistente do workspace: painel de conversa com o agent.loop (somente leitura, dentro da pasta do projeto)
// ====================================================
const assistantPanel = document.getElementById("assistant-panel");
const assistantButton = document.getElementById("btn-assistant");
const assistantKeysCard = document.getElementById("assistant-keys");
if (assistantKeysCard) {
  assistantKeys = createKeyManager({ root: assistantKeysCard, call, tr });
  document.querySelector('[data-settings-tab="language"]')?.addEventListener("click", () => void assistantKeys.refresh());
}
if (assistantPanel) {
  assistant = createAssistant({ root: assistantPanel, call, tr, getActiveId: () => state.activeId });
  const setAssistantOpen = (open) => {
    assistantPanel.hidden = !open;
    assistantButton?.setAttribute("aria-expanded", String(open));
    if (open) {
      void assistant.refresh();
      document.getElementById("assistant-input")?.focus();
    }
  };
  assistantButton?.addEventListener("click", () => setAssistantOpen(assistantPanel.hidden));
  document.getElementById("assistant-close")?.addEventListener("click", () => setAssistantOpen(false));
}

// ====================================================
// Orchestration & Multi-Agent Tasks Modal
// ====================================================
const orchModal = document.getElementById("orchestration-modal");

document.getElementById("btn-orchestration")?.addEventListener("click", async () => {
  if (orchModal) {
    orchModal.hidden = false;
    await populateOrchestrationModal();
  }
});

document.getElementById("orch-modal-close")?.addEventListener("click", () => {
  if (orchModal) orchModal.hidden = true;
});

async function populateOrchestrationModal() {
  if (!state.activeId) return;
  const fromSel = document.getElementById("delegate-from-select");
  const toSel = document.getElementById("delegate-to-select");
  if (!fromSel || !toSel) return;

  fromSel.innerHTML = "";
  toSel.innerHTML = "";

  const agents = state.agents || [];
  for (const ag of agents) {
    const opt1 = document.createElement("option");
    opt1.value = ag.id;
    opt1.textContent = `${ag.name} [${ag.role}]`;
    fromSel.appendChild(opt1);

    const opt2 = document.createElement("option");
    opt2.value = ag.id;
    opt2.textContent = `${ag.name} [${ag.role}]`;
    toSel.appendChild(opt2);
  }

  await loadOrchestrationTasks();
}

async function loadOrchestrationTasks() {
  const container = document.getElementById("orchestration-tasks-list");
  if (!container || !state.activeId) return;

  try {
    const tasks = await call("task.list", { workspaceId: state.activeId });
    if (tasks.length === 0) {
      container.innerHTML = '<div class="empty-state-text">Nenhuma tarefa registrada no workspace.</div>';
      return;
    }

    container.innerHTML = "";
    for (const t of tasks) {
      const row = document.createElement("div");
      row.style.background = "rgba(255,255,255,0.02)";
      row.style.borderBottom = "1px solid var(--border-subtle)";
      row.style.padding = "8px";
      row.style.fontSize = "12px";
      row.style.display = "flex";
      row.style.justifyContent = "space-between";
      row.style.alignItems = "center";

      const left = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = t.title;
      left.appendChild(title);

      const desc = document.createElement("div");
      desc.style.color = "var(--text-secondary)";
      desc.style.fontSize = "11px";
      desc.textContent = t.description;
      left.appendChild(desc);

      const statusBadge = document.createElement("span");
      statusBadge.className = `terminal-status-pill ${t.status === "completed" ? "running" : "idle"}`;
      statusBadge.textContent = t.status;

      row.appendChild(left);
      row.appendChild(statusBadge);
      container.appendChild(row);
    }
  } catch {
    container.innerHTML = '<div class="empty-state-text">Sem tarefas registradas.</div>';
  }
}

document.getElementById("delegate-task-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!state.activeId) return;
  const fromId = document.getElementById("delegate-from-select")?.value;
  const toId = document.getElementById("delegate-to-select")?.value;
  const title = document.getElementById("delegate-title-input")?.value;
  const prompt = document.getElementById("delegate-prompt-input")?.value;

  if (!fromId || !toId || !title || !prompt) return;

  try {
    const res = await call("agent.delegate", {
      workspaceId: state.activeId,
      fromAgentId: fromId,
      toAgentId: toId,
      title,
      prompt,
    });
    setStatus(res.reply, "saved");
    await loadOrchestrationTasks();
  } catch (err) {
    setStatus("Falha na delegação: " + err.message, "error");
  }
});

// ==========================================================================
// Notifications & Attention (Part L - Requirements 35 & 36)
// ==========================================================================
export function showToast(message, type = "info", duration = 4000) {
  // O contêiner nunca existiu no HTML: antes disto NENHUM aviso do app aparecia. Criado na primeira necessidade.
  let container = document.getElementById("toast-container");
  if (!container) {
    container = document.createElement("div");
    container.id = "toast-container";
    container.setAttribute("role", "status");
    container.setAttribute("aria-live", "polite");
    document.body.append(container);
  }

  const toast = document.createElement("div");
  toast.className = `toast ${type}`;

  const iconMap = {
    info: "ℹ️",
    success: "✅",
    warning: "⚠️",
    error: "❌",
  };
  const icon = document.createElement("span");
  icon.textContent = iconMap[type] || "ℹ️";

  const msg = document.createElement("span");
  msg.className = "toast-msg";
  msg.textContent = message;

  const close = document.createElement("span");
  close.className = "toast-close";
  close.textContent = "×";
  close.onclick = () => toast.remove();

  toast.append(icon, msg, close);
  container.append(toast);

  setTimeout(() => {
    toast.style.opacity = "0";
    toast.style.transition = "opacity 0.2s";
    setTimeout(() => toast.remove(), 200);
  }, duration);
}

// ==========================================================================
// Quick Navigation & Camera Focusing (Part L - Requirement 37)
// ==========================================================================
export function focusOnNode(nodeId) {
  const node = state.nodes.find((n) => n.id === nodeId);
  if (!node) return;
  const zoom = state.camera.zoom;
  state.camera.x = Math.round(node.x - els.viewport.clientWidth / 2 / zoom + node.w / 2);
  state.camera.y = Math.round(node.y - els.viewport.clientHeight / 2 / zoom + node.h / 2);
  applyCamera();
  scheduleSaveState();
  state.selectedNodeId = node.id;
  for (const el of document.querySelectorAll(".canvas-card")) {
    el.classList.toggle("selected", el.dataset.nodeId === node.id);
  }
}

// ==========================================================================
// File Explorer & Git Integration (Part J - Requirements 31 & 32)
// ==========================================================================

// ----------------------------------------------------
// Sticky Note Card (Cores, Markdown e Preview
// ----------------------------------------------------
function renderStickyNoteCard(node, card) {
  card.classList.add("sticky-note");
  const colorClass = node.payload?.color ? `color-${node.payload.color}` : "color-peach";
  card.classList.add(colorClass);

  const body = document.createElement("div");
  body.className = "node-body";
  // flex layout provided by CSS class

  // Toolbar contextual: paleta de cores + modo Raw/Preview
  const toolbar = document.createElement("div");
  toolbar.className = "note-context-toolbar";

  const colorPicker = document.createElement("div");
  colorPicker.className = "note-color-picker";
  const colors = [
    { name: "peach", hex: "#fef3c7", title: "Pêssego / Amarelo" },
    { name: "lavender", hex: "#f3e8ff", title: "Lavanda / Roxo" },
    { name: "sky", hex: "#e0f2fe", title: "Céu / Azul" },
    { name: "slate", hex: "#1e293b", title: "Ardósia / Escuro" },
  ];

  for (const c of colors) {
    const dot = document.createElement("span");
    dot.className = "note-color-dot";
    dot.className = "note-color-dot color-dot-" + c.name;
    dot.title = c.title;
    dot.addEventListener("click", async (e) => {
      e.stopPropagation();
      for (const col of colors) card.classList.remove(`color-${col.name}`);
      card.classList.add(`color-${c.name}`);
      node.payload = { ...(node.payload || {}), color: c.name };
      try {
        await call("node.update", { workspaceId: state.activeId, nodeId: node.id, patch: { payload: node.payload } });
      } catch {}
    });
    colorPicker.append(dot);
  }
  toolbar.append(colorPicker);

  const modeToggle = document.createElement("div");
  modeToggle.className = "note-mode-toggle";

  const rawBtn = document.createElement("button");
  rawBtn.type = "button";
  rawBtn.className = "note-mode-btn active";
  rawBtn.textContent = "Raw";

  const previewBtn = document.createElement("button");
  previewBtn.type = "button";
  previewBtn.className = "note-mode-btn";
  previewBtn.textContent = "Preview";

  modeToggle.append(rawBtn, previewBtn);
  toolbar.append(modeToggle);
  body.append(toolbar);

  const textarea = document.createElement("textarea");
  textarea.className = "note-textarea";
  textarea.value = typeof node.payload?.text === "string" ? node.payload.text : "";
  textarea.placeholder = "Escreva sua anotação em Markdown aqui...";

  const previewDiv = document.createElement("div");
  previewDiv.className = "note-preview";
  previewDiv.style.display = "none";

  function updatePreview() {
    const raw = textarea.value;
    if (!raw.trim()) {
      previewDiv.innerHTML = '<em class="empty-preview-text">Nota vazia...</em>';
      return;
    }
    // Renderizador simples e seguro de Markdown
    let html = raw
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/^### (.*$)/gim, "<h3>$1</h3>")
      .replace(/^## (.*$)/gim, "<h2>$1</h2>")
      .replace(/^# (.*$)/gim, "<h1>$1</h1>")
      .replace(/\*\*(.*?)\*\*/gim, "<strong>$1</strong>")
      .replace(/\*(.*?)\*/gim, "<em>$1</em>")
      .replace(/`([^\`]+)`/gim, "<code>$1</code>")
      .replace(/^\- (.*$)/gim, "<ul><li>$1</li></ul>")
      .replace(/<\/ul>\s*<ul>/g, "")
      .replace(/\n/g, "<br />");
    previewDiv.innerHTML = html;
  }

  rawBtn.addEventListener("click", () => {
    rawBtn.classList.add("active");
    previewBtn.classList.remove("active");
    textarea.style.display = "block";
    previewDiv.style.display = "none";
    textarea.focus();
  });

  previewBtn.addEventListener("click", () => {
    previewBtn.classList.add("active");
    rawBtn.classList.remove("active");
    updatePreview();
    textarea.style.display = "none";
    previewDiv.style.display = "block";
  });

  textarea.addEventListener("input", async () => {
    const text = textarea.value;
    node.payload = { ...(node.payload || {}), text };
    try {
      await call("node.update", { workspaceId: state.activeId, nodeId: node.id, patch: { payload: node.payload } });
    } catch {}
  });

  body.append(textarea);
  body.append(previewDiv);
  card.append(body);
}

// ----------------------------------------------------
// Freeform Text Node Card
// ----------------------------------------------------
function renderTextNodeCard(node, card) {
  card.classList.add("canvas-text-node");
  const body = document.createElement("div");
  body.className = "canvas-text-body";

  const textarea = document.createElement("textarea");
  textarea.className = "canvas-text-input";
  textarea.value = typeof node.payload?.text === "string" ? node.payload.text : "Texto Livre";
  textarea.placeholder = "Digite seu texto ou label...";

  textarea.addEventListener("input", async () => {
    const text = textarea.value;
    node.payload = { ...(node.payload || {}), text };
    try {
      await call("node.update", { workspaceId: state.activeId, nodeId: node.id, patch: { payload: node.payload } });
    } catch {}
  });

  body.append(textarea);
  card.append(body);
}

function renderFileTreeCard(node, card, header, _titleGroup) {
  card.classList.add("filetree-card");
  const body = document.createElement("div");
  body.className = "canvas-filetree-body";

  let currentPath = node.payload?.path || ".";
  let viewMode = node.payload?.viewMode || "list"; // "list" | "grid"
  let entries = [];
  let gitInfo = null;

  // Header Nav Bar dentro do nó
  const toolbar = document.createElement("div");
  toolbar.className = "filetree-search-bar";

  const backFolderBtn = document.createElement("button");
  backFolderBtn.type = "button";
  backFolderBtn.className = "portal-nav-btn";
  backFolderBtn.textContent = "‹";
  backFolderBtn.title = "Voltar pasta superior";
  backFolderBtn.addEventListener("click", () => {
    if (currentPath === "." || currentPath === "") return;
    const parts = currentPath.split(/[\\/]/).filter(Boolean);
    parts.pop();
    currentPath = parts.length > 0 ? parts.join("/") : ".";
    node.payload = { ...(node.payload || {}), path: currentPath };
    void loadData();
  });
  toolbar.append(backFolderBtn);

  const searchInput = document.createElement("input");
  searchInput.type = "text";
  searchInput.placeholder = "Filtrar arquivos...";
  searchInput.className = "filetree-search-input";
  toolbar.append(searchInput);

  const viewToggle = document.createElement("div");
  viewToggle.className = "filetree-view-toggle";

  const listBtn = document.createElement("button");
  listBtn.type = "button";
  listBtn.className = `filetree-toggle-btn ${viewMode === "list" ? "active" : ""}`;
  listBtn.textContent = "≡";
  listBtn.title = "Visualização em Lista";

  const gridBtn = document.createElement("button");
  gridBtn.type = "button";
  gridBtn.className = `filetree-toggle-btn ${viewMode === "grid" ? "active" : ""}`;
  gridBtn.textContent = "☷";
  gridBtn.title = "Visualização em Grid";

  listBtn.addEventListener("click", () => {
    viewMode = "list";
    listBtn.classList.add("active");
    gridBtn.classList.remove("active");
    renderContent(searchInput.value);
  });

  gridBtn.addEventListener("click", () => {
    viewMode = "grid";
    gridBtn.classList.add("active");
    listBtn.classList.remove("active");
    renderContent(searchInput.value);
  });

  viewToggle.append(listBtn, gridBtn);
  toolbar.append(viewToggle);

  const refreshBtn = document.createElement("button");
  refreshBtn.type = "button";
  refreshBtn.className = "node-btn";
  refreshBtn.textContent = "↻";
  refreshBtn.title = "Recarregar arquivos e Git";
  refreshBtn.style.padding = "2px 6px";
  toolbar.append(refreshBtn);

  const folderBtn = document.createElement("button");
  folderBtn.type = "button";
  folderBtn.className = "node-btn filetree-folder-btn";
  folderBtn.textContent = "📁";
  folderBtn.title = "Trocar a pasta do projeto";
  folderBtn.style.padding = "2px 6px";
  folderBtn.addEventListener("click", () => void chooseProjectFolder());
  toolbar.append(folderBtn);

  body.append(toolbar);

  // Breadcrumbs
  const breadcrumbBar = document.createElement("div");
  breadcrumbBar.style.padding = "4px 10px";
  breadcrumbBar.style.fontSize = "10px";
  breadcrumbBar.style.color = "#94a3b8";
  breadcrumbBar.style.borderBottom = "1px solid rgba(255,255,255,0.06)";
  breadcrumbBar.style.whiteSpace = "nowrap";
  breadcrumbBar.style.overflow = "hidden";
  breadcrumbBar.style.textOverflow = "ellipsis";
  body.append(breadcrumbBar);

  const contentArea = document.createElement("div");
  contentArea.style.flex = "1";
  contentArea.style.display = "flex";
  contentArea.style.flexDirection = "column";
  contentArea.style.overflow = "hidden";
  body.append(contentArea);

  card.append(body);

  async function openFileViewer(filePath) {
    contentArea.replaceChildren();
    const loading = document.createElement("div");
    loading.style.padding = "16px";
    loading.style.color = "#94a3b8";
    loading.textContent = `Lendo ${filePath}...`;
    contentArea.append(loading);

    try {
      const res = await call("file.read", { workspaceId: state.activeId, path: filePath });
      contentArea.replaceChildren();

      const viewer = document.createElement("div");
      viewer.className = "file-viewer-editor";

      const vHeader = document.createElement("div");
      vHeader.className = "file-viewer-header";

      const backBtn = document.createElement("button");
      backBtn.type = "button";
      backBtn.className = "file-viewer-back-btn";
      backBtn.textContent = "← Lista";
      backBtn.addEventListener("click", () => renderContent(searchInput.value));

      const vTitle = document.createElement("span");
      vTitle.className = "file-viewer-title";
      vTitle.textContent = filePath.split(/[\\/]/).pop();

      const vActions = document.createElement("div");
      vActions.className = "file-viewer-actions";

      const saveBtn = document.createElement("button");
      saveBtn.type = "button";
      saveBtn.className = "file-viewer-save-btn";
      saveBtn.textContent = "💾 Salvar";

      vActions.append(saveBtn);
      vHeader.append(backBtn, vTitle, vActions);
      viewer.append(vHeader);

      const textarea = document.createElement("textarea");
      textarea.className = "file-viewer-textarea";
      textarea.value = res.content || "";
      textarea.spellcheck = false;

      saveBtn.addEventListener("click", async () => {
        try {
          saveBtn.disabled = true;
          saveBtn.textContent = "Salvando...";
          await call("file.write", { workspaceId: state.activeId, path: filePath, content: textarea.value });
          showToast(`Arquivo salvo: ${vTitle.textContent}`, "success", 2000);
          saveBtn.textContent = "💾 Salvo!";
          setTimeout(() => {
            saveBtn.disabled = false;
            saveBtn.textContent = "💾 Salvar";
          }, 1500);
        } catch (saveErr) {
          showToast(`Erro ao salvar: ${saveErr.message}`, "error", 3000);
          saveBtn.disabled = false;
          saveBtn.textContent = "💾 Salvar";
        }
      });

      viewer.append(textarea);
      contentArea.append(viewer);
    } catch (err) {
      contentArea.innerHTML = `<div class="empty-state-error">Erro ao abrir arquivo: ${err.message || err}</div>`;
    }
  }

  async function loadData() {
    const folder = projectFolderName();
    breadcrumbBar.textContent = `📁 ${folder || "sem pasta"}${currentPath === "." || currentPath === "" ? "" : ` / ${currentPath.replace(/\//g, " / ")}`}`;
    breadcrumbBar.title = workspaceDir(state.workspaces.find((w) => w.id === state.activeId)) || "Este projeto não tem pasta";
    contentArea.replaceChildren();
    const loading = document.createElement("div");
    loading.style.padding = "10px";
    loading.style.color = "#94a3b8";
    loading.textContent = "Lendo diretório...";
    contentArea.append(loading);

    try {
      const [listRes, statusRes] = await Promise.all([
        call("file.list", { workspaceId: state.activeId, path: currentPath }).catch((e) => ({ error: e.message || String(e) })),
        call("git.status", { workspaceId: state.activeId, path: currentPath }).catch(() => null),
      ]);

      if (listRes.error) {
        const missing = /^(NO_PROJECT_DIRECTORY|PROJECT_DIRECTORY_MISSING)/.test(listRes.error);
        const box = document.createElement("div");
        box.className = missing ? "filetree-empty" : "empty-state-error";
        const msg = document.createElement("p");
        msg.textContent = missing
          ? listRes.error.startsWith("NO_PROJECT_DIRECTORY")
            ? "Este projeto ainda não tem uma pasta. Escolha a pasta para ver os arquivos e o git dela aqui."
            : "A pasta deste projeto não existe mais. Escolha outra para continuar."
          : `Não foi possível ler a pasta: ${listRes.error}`;
        box.append(msg);
        if (missing) {
          const pick = document.createElement("button");
          pick.type = "button";
          pick.className = "action-btn primary";
          pick.textContent = "Escolher a pasta do projeto…";
          pick.addEventListener("click", () => void chooseProjectFolder());
          box.append(pick);
        }
        contentArea.replaceChildren(box);
        const dead = header.querySelector(".git-branch-badge");
        if (dead) dead.hidden = true;
        return;
      }

      entries = listRes.items || [];
      gitInfo = statusRes;

      const branchBadge = header.querySelector(".git-branch-badge");
      if (branchBadge) {
        branchBadge.hidden = !gitInfo?.available;
        branchBadge.textContent = gitInfo?.branch ? ` ${gitInfo.branch}` : "";
      }

      renderContent(searchInput.value);
    } catch (e) {
      contentArea.textContent = `Erro ao carregar: ${e.message || e}`;
    }
  }

  function renderContent(filter = "") {
    contentArea.replaceChildren();
    const lowerFilter = filter.trim().toLowerCase();
    const filtered = lowerFilter
      ? entries.filter((e) => e.name.toLowerCase().includes(lowerFilter))
      : entries;

    if (filtered.length === 0) {
      const empty = document.createElement("div");
      empty.style.padding = "12px";
      empty.style.color = "#64748b";
      empty.textContent = lowerFilter ? "Nenhum arquivo corresponde ao filtro." : "Diretório vazio.";
      contentArea.append(empty);
      return;
    }

    if (viewMode === "grid") {
      const grid = document.createElement("div");
      grid.className = "filetree-grid";

      for (const item of filtered) {
        const itemEl = document.createElement("div");
        itemEl.className = "filetree-grid-item";
        itemEl.title = item.path || item.name;

        const icon = document.createElement("div");
        icon.className = "filetree-grid-icon";
        icon.textContent = item.isDirectory ? "📁" : (item.name.endsWith(".md") ? "📝" : item.name.endsWith(".json") ? "📦" : item.name.endsWith(".ts") || item.name.endsWith(".js") ? "📄" : "📃");

        const name = document.createElement("div");
        name.className = "filetree-grid-name";
        name.textContent = item.name;

        itemEl.append(icon, name);

        itemEl.addEventListener("dblclick", () => {
          if (item.isDirectory) {
            currentPath = item.path || (currentPath === "." ? item.name : `${currentPath}/${item.name}`);
            void loadData();
          } else {
            void openFileViewer(item.path || (currentPath === "." ? item.name : `${currentPath}/${item.name}`));
          }
        });

        grid.append(itemEl);
      }
      contentArea.append(grid);
    } else {
      const treeList = document.createElement("div");
      treeList.className = "filetree-list";

      for (const item of filtered) {
        const row = document.createElement("div");
        row.className = `tree-item ${item.isDirectory ? "folder" : "file"}`;

        const icon = document.createElement("span");
        icon.className = "tree-icon";
        icon.textContent = item.isDirectory ? "📁" : (item.name.endsWith(".md") ? "📝" : item.name.endsWith(".json") ? "📦" : "📄");

        const name = document.createElement("span");
        name.textContent = item.name;
        name.style.flex = "1";
        name.style.overflow = "hidden";
        name.style.textOverflow = "ellipsis";
        name.style.whiteSpace = "nowrap";

        row.append(icon, name);

        row.addEventListener("dblclick", () => {
          if (item.isDirectory) {
            currentPath = item.path || (currentPath === "." ? item.name : `${currentPath}/${item.name}`);
            void loadData();
          } else {
            void openFileViewer(item.path || (currentPath === "." ? item.name : `${currentPath}/${item.name}`));
          }
        });

        const copyBtn = document.createElement("button");
        copyBtn.type = "button";
        copyBtn.className = "tree-item-path-btn";
        copyBtn.title = "Copiar caminho";
        copyBtn.textContent = "📋";
        copyBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          navigator.clipboard?.writeText(item.path || item.name);
          showToast(`Caminho copiado: ${item.name}`, "info", 1500);
        });
        row.append(copyBtn);

        treeList.append(row);
      }
      contentArea.append(treeList);
    }
  }

  searchInput.addEventListener("input", () => renderContent(searchInput.value));
  refreshBtn.addEventListener("click", () => void loadData());
  void loadData();
}

// ==========================================================================
// Portal & Browser Automation (Part K - Requirements 33 & 34)
// ==========================================================================
// ----------------------------------------------------------------------------------------------------------------
// Portal: um navegador de verdade. A página roda num WebContentsView do processo principal (sessão isolada, só
// http/https); o card tem a barra de endereço e o retângulo onde a página aparece. A cada quadro mandamos os limites
// desse retângulo ao processo principal, que posiciona o navegador por cima.
// ----------------------------------------------------------------------------------------------------------------
const portalStates = new Map(); // nodeId -> estado mais recente (url, título, carregando, voltar/avançar, erro)
const portalOpened = new Set(); // portais já criados no processo principal nesta execução
const portalSent = new Map(); // nodeId -> últimos limites enviados (evita IPC repetido)
const portalPersistTimers = new Map();
let portalFrame = 0;

function portalHost(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function portalOverlayOpen() {
  return Boolean(
    document.querySelector(".modal-overlay:not([hidden]), #context-menu:not([hidden]), #wire-menu:not([hidden]), #palette-modal:not([hidden])"),
  );
}

function formatAxTree(node, depth = 0, lines = []) {
  const pad = "  ".repeat(depth);
  lines.push(`${pad}${node.role}${node.name ? ` "${node.name}"` : ""}${node.value ? ` = ${node.value}` : ""}`);
  for (const child of node.children ?? []) formatAxTree(child, depth + 1, lines);
  return lines;
}

/** Atualiza a barra de um card de portal com o estado vindo do processo principal. */
function paintPortal(nodeId) {
  const card = document.querySelector(`.canvas-card[data-id="${nodeId}"]`);
  const st = portalStates.get(nodeId);
  if (!card || !st) return;
  const input = card.querySelector(".portal-url-input");
  if (input && document.activeElement !== input && st.url && st.url !== "about:blank") input.value = st.url;
  card.querySelector(".portal-back")?.toggleAttribute("disabled", !st.canGoBack);
  card.querySelector(".portal-forward")?.toggleAttribute("disabled", !st.canGoForward);
  const reload = card.querySelector(".portal-reload");
  if (reload) {
    reload.textContent = st.loading ? "✕" : "↻";
    reload.title = st.loading ? "Parar de carregar" : "Recarregar página";
    reload.dataset.loading = st.loading ? "1" : "0";
  }
  card.classList.toggle("portal-loading", Boolean(st.loading));
  const hint = card.querySelector(".portal-hint");
  if (hint) hint.hidden = Boolean(st.url && st.url !== "about:blank") || Boolean(st.error);
  const err = card.querySelector(".portal-error");
  if (err) {
    err.hidden = !st.error;
    err.textContent = st.error ? `Não foi possível abrir a página: ${st.error}` : "";
  }
  const holder = card.querySelector(".portal-viewport");
  if (holder) holder.title = st.title || "";
}

function persistPortalUrl(node, url) {
  if (!url || url === "about:blank" || node.payload?.url === url) return;
  node.payload = { ...(node.payload || {}), url };
  clearTimeout(portalPersistTimers.get(node.id));
  portalPersistTimers.set(
    node.id,
    setTimeout(() => {
      void call("node.update", { workspaceId: state.activeId, nodeId: node.id, patch: { payload: node.payload } }).catch(() => {});
    }, 600),
  );
}

function onPortalState(st) {
  if (!st || typeof st.id !== "string") return;
  portalStates.set(st.id, st);
  const node = state.nodes.find((n) => n.id === st.id);
  if (node && !st.loading) persistPortalUrl(node, st.url);
  paintPortal(st.id);
}

async function portalCall(message) {
  try {
    return await api.portal(message);
  } catch {
    return { ok: false, error: "portais indisponíveis" };
  }
}

/** Fecha no processo principal os portais cujo nó não existe mais (troca de projeto, nó apagado ou descarregado). */
function syncPortalOwnership() {
  const ids = state.nodes.filter((n) => n.kind === "file" && n.payload?.type === "portal" && !n.payload?.unloaded).map((n) => n.id);
  for (const id of [...portalOpened]) {
    if (!ids.includes(id)) {
      portalOpened.delete(id);
      portalStates.delete(id);
      portalSent.delete(id);
    }
  }
  void portalCall({ op: "keep", ids });
}

function startPortalLoop() {
  if (!portalFrame) portalFrame = requestAnimationFrame(portalTick);
}

function portalTick() {
  portalFrame = 0;
  const holders = [...document.querySelectorAll(".portal-viewport[data-portal-id]")];
  if (holders.length === 0) return; // sem portal na tela: o laço para e recomeça quando um card de portal for desenhado
  const overlay = portalOverlayOpen();
  const area = els.viewport.getBoundingClientRect();
  const zoom = state.camera.zoom;
  for (const holder of holders) {
    const id = holder.dataset.portalId;
    const r = holder.getBoundingClientRect();
    // O navegador é uma janela nativa: ele não é cortado pela interface. Só aparece quando o retângulo inteiro está
    // dentro da área do canvas, sem menu/janela por cima e sem outro card cobrindo o centro.
    let visible = !overlay && holder.dataset.hold !== "1" && r.width > 60 && r.height > 60 && r.left >= area.left - 0.5 && r.top >= area.top - 0.5 && r.right <= area.right + 0.5 && r.bottom <= area.bottom + 0.5;
    if (visible) {
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      visible = Boolean(top && (top === holder || holder.contains(top)));
    }
    const bounds = { x: r.left, y: r.top, width: r.width, height: r.height, visible, zoom };
    const key = `${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)},${Math.round(r.height)},${visible},${zoom}`;
    const prev = portalSent.get(id);
    if (prev?.key === key) continue;
    const wasVisible = prev?.visible ?? false;
    portalSent.set(id, { key, visible });
    const img = holder.querySelector(".portal-snapshot");
    if (!visible && wasVisible) {
      // escondendo: guarda uma imagem da página para o card não ficar vazio
      void portalCall({ op: "bounds", id, bounds, snapshot: true }).then((res) => {
        if (res?.image && img) {
          img.src = res.image;
          img.hidden = false;
        }
      });
    } else {
      void portalCall({ op: "bounds", id, bounds });
      if (visible && img) img.hidden = true;
    }
  }
  portalFrame = requestAnimationFrame(portalTick);
}

/**
 * Expande o portal para ocupar quase toda a área visível do canvas (e volta ao tamanho e posição de antes).
 * Os limites do navegador nativo seguem o card sozinhos (o laço de sincronização roda a cada quadro).
 */
async function togglePortalExpansion(node, card) {
  const zoom = state.camera.zoom;
  if (!node._expanded) {
    node._beforeExpand = { x: node.x, y: node.y, w: node.w, h: node.h };
    const margin = 20 / zoom;
    const top = 70 / zoom; // abaixo da barra de ferramentas flutuante
    node.x = Math.round(state.camera.x + margin);
    node.y = Math.round(state.camera.y + top);
    node.w = Math.max(320, Math.round(els.viewport.clientWidth / zoom - 2 * margin));
    node.h = Math.max(240, Math.round(els.viewport.clientHeight / zoom - top - margin));
    node._expanded = true;
  } else {
    const prev = node._beforeExpand ?? { x: node.x, y: node.y, w: 480, h: 340 };
    Object.assign(node, prev);
    node._expanded = false;
  }
  card.classList.toggle("expanded", node._expanded);
  card.style.left = `${node.x}px`;
  card.style.top = `${node.y}px`;
  card.style.width = `${node.w}px`;
  card.style.height = `${node.h}px`;
  renderConnections();
  await call("node.move", { workspaceId: state.activeId, id: node.id, x: node.x, y: node.y, w: node.w, h: node.h }).catch(() => {});
}

function renderPortalCard(node, card) {
  if (node._expanded) card.classList.add("expanded");
  card.classList.add("portal-card");
  const id = node.id;
  const body = document.createElement("div");
  body.className = "canvas-portal-body";

  const navBar = document.createElement("div");
  navBar.className = "portal-navbar";

  const mkBtn = (cls, text, title) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `portal-nav-btn ${cls}`;
    b.textContent = text;
    b.title = title;
    return b;
  };
  const backBtn = mkBtn("portal-back", "‹", "Voltar");
  const forwardBtn = mkBtn("portal-forward", "›", "Avançar");
  const reloadBtn = mkBtn("portal-reload reload-btn", "↻", "Recarregar página");
  backBtn.disabled = true;
  forwardBtn.disabled = true;
  const navBtns = document.createElement("div");
  navBtns.className = "portal-nav-buttons";
  navBtns.append(backBtn, forwardBtn, reloadBtn);
  navBar.append(navBtns);

  const urlForm = document.createElement("form");
  urlForm.className = "portal-url-form";
  const urlInput = document.createElement("input");
  urlInput.type = "text";
  urlInput.className = "portal-url-input";
  urlInput.value = node.payload?.url || "";
  urlInput.placeholder = "Digite um endereço (ex.: github.com ou localhost:3000)";
  urlInput.setAttribute("aria-label", "Endereço do portal");
  urlInput.spellcheck = false;
  urlForm.append(urlInput);
  navBar.append(urlForm);

  const treeBtn = mkBtn("portal-signin-badge portal-tree-btn", "Árvore", "Árvore de acessibilidade da página (o que um agente enxerga)");
  const extBtn = mkBtn("portal-signin-badge portal-ext-btn", "↗", "Abrir no navegador padrão do Windows");
  navBar.append(treeBtn, extBtn);
  body.append(navBar);

  // Onde a página aparece (o navegador nativo é posicionado por cima deste retângulo)
  const holder = document.createElement("div");
  holder.className = "portal-viewport";
  holder.dataset.portalId = id;
  const snapshot = document.createElement("img");
  snapshot.className = "portal-snapshot";
  snapshot.alt = "";
  snapshot.hidden = true;
  const hint = document.createElement("div");
  hint.className = "portal-hint";
  hint.textContent = "Digite um endereço acima e tecle Enter para abrir uma página.";
  hint.hidden = Boolean(node.payload?.url);
  const err = document.createElement("div");
  err.className = "portal-error";
  err.hidden = true;
  const treePanel = document.createElement("pre");
  treePanel.className = "portal-a11y-tree";
  treePanel.hidden = true;
  holder.append(snapshot, hint, err, treePanel);
  body.append(holder);
  card.append(body);

  const go = async (raw) => {
    const url = raw.trim();
    if (!url) return;
    const res = await portalCall({ op: "navigate", id, url });
    portalOpened.add(id);
    if (res?.ok === false) showToast(res.error || "Endereço inválido", "error");
    startPortalLoop();
  };

  urlForm.addEventListener("submit", (e) => {
    e.preventDefault();
    urlInput.blur(); // como num navegador: ao terminar de carregar, a barra mostra o endereço final
    void go(urlInput.value);
  });
  backBtn.addEventListener("click", () => void portalCall({ op: "back", id }));
  forwardBtn.addEventListener("click", () => void portalCall({ op: "forward", id }));
  reloadBtn.addEventListener("click", () => void portalCall({ op: reloadBtn.dataset.loading === "1" ? "stop" : "reload", id }));
  extBtn.addEventListener("click", async () => {
    const res = await portalCall({ op: "external", id });
    if (res?.ok === false) showToast("Abra uma página http/https primeiro", "info");
  });
  treeBtn.addEventListener("click", async () => {
    if (!treePanel.hidden) {
      treePanel.hidden = true;
      delete holder.dataset.hold;
      return;
    }
    const res = await portalCall({ op: "tree", id });
    if (res?.ok === false || !res?.tree) {
      showToast(res?.error || "Abra uma página primeiro", "info");
      return;
    }
    treePanel.textContent = formatAxTree(res.tree).join("\n");
    treePanel.hidden = false;
    holder.dataset.hold = "1"; // o navegador nativo sai de cima para o painel aparecer
  });

  // cria (ou reaproveita) o navegador deste portal no processo principal
  const first = !portalOpened.has(id);
  portalOpened.add(id);
  void portalCall({ op: "open", id, ...(first && node.payload?.url ? { url: node.payload.url } : {}) }).then((res) => {
    if (res?.ok === false) {
      err.hidden = false;
      err.textContent = res.error || "Não foi possível criar o portal";
    } else if (res?.state) {
      portalStates.set(id, res.state);
      paintPortal(id);
    }
  });
  if (portalStates.has(id)) paintPortal(id);
  startPortalLoop();
}

// ==========================================================================
// Command Palette (Ctrl+K) Implementation (Part L - Requirement 37)
// ==========================================================================
function initCommandPalette() {
  const modal = document.getElementById("palette-modal");
  const input = document.getElementById("palette-input");
  const results = document.getElementById("palette-results");
  if (!modal || !input || !results) return;

  let activeIndex = 0;
  let items = [];

  function openPalette() {
    modal.hidden = false;
    input.value = "";
    activeIndex = 0;
    updateResults("");
    input.focus();
  }

  function closePalette() {
    modal.hidden = true;
    input.value = "";
  }

  function updateResults(query) {
    results.replaceChildren();
    const q = query.trim().toLowerCase();
    items = [];

    for (const n of state.nodes) {
      const p = n.payload || {};
      const title = p.name || p.title || p.text?.slice(0, 30) || n.kind;
      items.push({
        type: "node",
        nodeId: n.id,
        kind: n.kind,
        title: `${title} (${n.kind})`,
        meta: `Posição: (${n.x}, ${n.y})`,
        icon: n.kind === "agent" ? "🤖" : n.kind === "terminal" ? ">_" : n.kind === "file" ? (p.type === "portal" ? "🌐" : "📁") : "📝",
        action: () => focusOnNode(n.id),
      });
    }

    const actions = [
      { title: "+ Novo terminal", icon: ">_", action: () => openTerminalModal(null, "none") },
      { title: "+ Adicionar Árvore de Arquivos & Git", icon: "📁", action: () => addFileTree() },
      { title: "+ Adicionar Navegador Portal Web", icon: "🌐", action: () => addPortal() },
      { title: "+ Adicionar Nota Adesiva", icon: "📝", action: () => addNote() },
      { title: "Centralizar Câmera no Canvas", icon: "🎯", action: () => {
        state.camera = { x: 0, y: 0, zoom: 1 };
        applyCamera();
        scheduleSaveState();
      }},
    ];
    for (const a of actions) {
      items.push({
        type: "action",
        title: a.title,
        meta: "Comando Rápido",
        icon: a.icon,
        action: a.action,
      });
    }

    const filtered = q
      ? items.filter((it) => it.title.toLowerCase().includes(q) || it.meta?.toLowerCase().includes(q))
      : items;

    if (filtered.length === 0) {
      const empty = document.createElement("div");
      empty.style.padding = "16px";
      empty.style.textAlign = "center";
      empty.style.color = "#64748b";
      empty.textContent = "Nenhum resultado correspondente.";
      results.append(empty);
      return;
    }

    filtered.forEach((it, idx) => {
      const row = document.createElement("div");
      row.className = `palette-item ${idx === activeIndex ? "active" : ""}`;
      row.innerHTML = `
        <span class="palette-item-icon">${it.icon}</span>
        <div class="palette-item-content">
          <span class="palette-item-title">${it.title}</span>
          <span class="palette-item-meta">${it.meta}</span>
        </div>
      `;
      row.addEventListener("click", () => {
        closePalette();
        it.action();
      });
      results.append(row);
    });
  }

  window.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (modal.hidden) openPalette();
      else closePalette();
    } else if (e.key === "Escape" && !modal.hidden) {
      closePalette();
    }
  });

  input.addEventListener("input", () => {
    activeIndex = 0;
    updateResults(input.value);
  });

  input.addEventListener("keydown", (e) => {
    const listItems = results.querySelectorAll(".palette-item");
    if (e.key === "ArrowDown") {
      e.preventDefault();
      activeIndex = (activeIndex + 1) % listItems.length;
      listItems.forEach((el, i) => el.classList.toggle("active", i === activeIndex));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      activeIndex = (activeIndex - 1 + listItems.length) % listItems.length;
      listItems.forEach((el, i) => el.classList.toggle("active", i === activeIndex));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const current = listItems[activeIndex];
      if (current) current.click();
    }
  });

  modal.addEventListener("click", (e) => {
    if (e.target === modal) closePalette();
  });
}

// Inicializa a Paleta de Comandos
initCommandPalette();

// ====================================================
// Calixto Language Engine: idioma da interface e configurações de tradução
// ====================================================
const LANG_ENGINE = (() => {
  const I18N = window.CalixtoI18n;
  const $ = (id) => document.getElementById(id);
  if (!I18N || !$("lang-interface")) return null;

  let current = null; // últimas configurações devolvidas pelo servidor (já saneadas)

  const fillLangSelect = (select, withOriginal) => {
    select.replaceChildren();
    if (withOriginal) {
      const o = new Option("Original (sem tradução)", "original");
      select.add(o);
    }
    for (const code of I18N.LANGS) select.add(new Option(I18N.NATIVE_NAME[code] ?? code, code));
  };
  fillLangSelect($("lang-interface"), false);
  fillLangSelect($("lang-user"), false);
  fillLangSelect($("lang-agent-default"), true);
  fillLangSelect($("lang-agent-lang"), true);

  async function save(patch) {
    try {
      const r = await call("language.settings.set", { settings: patch });
      current = r.settings;
      render();
      return true;
    } catch (err) {
      setStatus("erro ao salvar as configurações de idioma (" + (err.code ?? "?") + ")", "error");
      return false;
    }
  }

  function renderAgents() {
    const list = $("lang-agent-list");
    list.replaceChildren();
    const entries = Object.entries(current.agentLangs ?? {});
    for (const [name, lang] of entries) {
      const row = document.createElement("div");
      row.className = "lang-agent-row";
      const label = document.createElement("span");
      label.className = "lang-agent-name";
      label.textContent = name; // nome do agente é dado do usuário: nunca traduzido
      label.setAttribute("data-no-i18n", "");
      const value = document.createElement("span");
      value.className = "lang-agent-value";
      value.setAttribute("data-no-i18n", "");
      value.textContent = lang === "original" ? I18N.t("Original (sem tradução)") : (I18N.NATIVE_NAME[lang] ?? lang);
      const del = document.createElement("button");
      del.type = "button";
      del.className = "lang-btn lang-remove";
      del.textContent = "Remover";
      del.addEventListener("click", () => {
        const next = { ...current.agentLangs };
        delete next[name];
        void save({ agentLangs: next });
      });
      row.append(label, value, del);
      list.append(row);
    }
  }

  function render() {
    if (!current) return;
    $("lang-interface").value = current.interfaceLang;
    $("lang-user").value = current.userLang;
    $("lang-agent-default").value = current.defaultAgentLang;
    $("lang-enabled").checked = Boolean(current.enabled);
    $("lang-optimize").checked = Boolean(current.optimize);
    $("lang-show-original").checked = Boolean(current.showOriginal);
    $("lang-verify").value = current.verifyTranslation ?? "suspicious";
    langCfg = current; // o resto do app (selos dos agentes, modo conversa) usa as mesmas configurações
    refreshLangChips();
    const p = current.provider ?? {};
    $("lang-provider").value = p.kind ?? "none";
    $("lang-url").value = p.baseUrl ?? "";
    $("lang-model").value = p.model ?? "";
    const isCloud = p.kind === "nvidia" || p.kind === "groq" || p.kind === "google"; // endereço fixo, chave do cofre
    const hasServer = p.kind === "lmstudio" || p.kind === "openai-compatible" || isCloud;
    $("lang-url").disabled = !hasServer || isCloud;
    $("lang-model").disabled = !hasServer;
    $("lang-external").checked = Boolean(p.allowExternal);
    $("lang-private").checked = Boolean(current.privateProject);
    $("lang-glossary").value = (current.glossary ?? []).join("\n");
    $("lang-budget").value = String(current.tokenBudget?.perAgent ?? 0);
    $("lang-budget-policy").value = current.tokenBudget?.policy ?? "warn";
    renderAgents();
  }

  async function load() {
    try {
      current = (await call("language.settings.get", {})).settings;
      // o idioma da interface salvo aqui e o da tela devem coincidir: a preferência local vale (já foi aplicada)
      render();
      await loadMetrics();
    } catch (err) {
      setStatus("erro ao ler as configurações de idioma (" + (err.code ?? "?") + ")", "error");
    }
  }

  async function loadMetrics() {
    const box = $("lang-metrics");
    try {
      const m = await call("language.metrics", {});
      const s = m.snapshot;
      const rows = [
        ["Traduções", s.translations],
        ["Falhas", s.failures],
        ["Provedor externo (envios)", s.externalSends],
        ["Tokens antes → depois", `${s.tokensBefore} → ${s.tokensAfter}`],
        ["Economia medida", s.savedPercent === null || s.savedPercent === undefined ? tr("n/d (sem tokenizador do modelo)") : `${Number(s.savedPercent).toFixed(1)} %`],
        ["Tokens gastos só traduzindo", s.translationTokens],
        ["Latência média", `${Math.round(s.avgLatencyMs)} ms`],
        ["Acertos de cache", `${Math.round((s.cacheHitRate ?? 0) * 100)} %`],
        ["Pares de idioma", Object.entries(s.byLanguagePair ?? {}).map(([k, v]) => `${k}: ${v}`).join(", ") || "-"],
        ["Provedores usados", Object.entries(s.byProvider ?? {}).map(([k, v]) => `${k}: ${v}`).join(", ") || "-"],
      ];
      box.replaceChildren();
      for (const [label, value] of rows) {
        const row = document.createElement("div");
        row.className = "lang-metric";
        const k = document.createElement("span");
        k.textContent = label;
        const v = document.createElement("strong");
        v.textContent = String(value);
        v.setAttribute("data-no-i18n", "");
        row.append(k, v);
        box.append(row);
      }
    } catch {
      box.textContent = "-";
    }
  }

  // ---- eventos
  $("lang-interface").addEventListener("change", (e) => {
    const lang = e.target.value;
    I18N.setLang(lang); // vale na hora e fica salvo neste computador
    void save({ interfaceLang: lang });
  });
  $("lang-user").addEventListener("change", (e) => void save({ userLang: e.target.value }));
  $("lang-agent-default").addEventListener("change", (e) => void save({ defaultAgentLang: e.target.value }));
  $("lang-enabled").addEventListener("change", (e) => void save({ enabled: e.target.checked }));
  $("lang-optimize").addEventListener("change", (e) => void save({ optimize: e.target.checked }));
  $("lang-show-original").addEventListener("change", (e) => void save({ showOriginal: e.target.checked }));
  $("lang-verify").addEventListener("change", (e) => void save({ verifyTranslation: e.target.value }));
  $("lang-private").addEventListener("change", (e) => void save({ privateProject: e.target.checked }));
  $("lang-external").addEventListener("change", (e) => {
    if (e.target.checked && !window.confirm(I18N.t("Envia o texto para fora deste computador (código, caminhos e segredos já saem ocultos). Ligue só se confiar no serviço."))) {
      e.target.checked = false;
      return;
    }
    void save({ provider: { allowExternal: e.target.checked } });
  });
  $("lang-provider").addEventListener("change", (e) => {
    const kind = e.target.value;
    const patch = { kind };
    if (kind === "lmstudio" && !$("lang-url").value.trim()) patch.baseUrl = "http://127.0.0.1:1234/v1";
    // escolher NVIDIA, Groq ou Google já é a decisão de usar o serviço: liga o envio (o "Projeto privado" continua bloqueando)
    if (kind === "nvidia" || kind === "groq" || kind === "google") patch.allowExternal = true;
    void save({ provider: patch });
  });
  $("lang-url").addEventListener("change", (e) => void save({ provider: { baseUrl: e.target.value.trim() } }));
  $("lang-model").addEventListener("change", (e) => void save({ provider: { model: e.target.value.trim() } }));
  $("lang-glossary").addEventListener("change", (e) => {
    const terms = e.target.value.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
    void save({ glossary: terms });
  });
  const saveBudget = () => void save({ tokenBudget: { perAgent: Number($("lang-budget").value) || 0, policy: $("lang-budget-policy").value } });
  $("lang-budget").addEventListener("change", saveBudget);
  $("lang-budget-policy").addEventListener("change", saveBudget);

  $("lang-agent-add").addEventListener("click", () => {
    const name = $("lang-agent-name").value.trim();
    if (!name) return;
    $("lang-agent-name").value = "";
    void save({ agentLangs: { ...(current?.agentLangs ?? {}), [name]: $("lang-agent-lang").value } });
  });

  $("lang-test-run").addEventListener("click", async () => {
    const text = $("lang-test-text").value;
    const status = $("lang-test-status");
    if (!text.trim()) return;
    status.textContent = "…";
    try {
      const { result: r } = await call("language.preview", { text });
      $("lang-test-orig").textContent = r.original;
      $("lang-test-out").textContent = r.text;
      const t = r.tokens;
      status.textContent = [
        `${String(r.from).toUpperCase()} → ${r.to ? String(r.to).toUpperCase() : "-"}`,
        r.translated
          ? tr("provedor: {id}", { id: r.providerId })
          : r.fallbackReason
            ? tr("sem tradução ({reason})", { reason: r.fallbackReason })
            : tr("sem tradução"),
        // só mostra porcentagem quando o tokenizador do modelo mediu os dois lados; estimativa não vira "economia"
        t.reliable && t.deltaPercent !== null
          ? tr("tokens {a} → {b} ({pct} %, {kind})", { a: t.before, b: t.after, pct: Number(t.deltaPercent).toFixed(1), kind: tr("medido") })
          : tr("tokens {a} → {b} (estimado, sem % de economia: falta o tokenizador do modelo)", { a: t.before, b: t.after }),
        `${r.ms} ms`,
      ].join(" · ");
      await loadMetrics();
    } catch (err) {
      status.textContent = "erro (" + (err.code ?? "?") + ")";
    }
  });
  $("lang-metrics-refresh").addEventListener("click", () => void loadMetrics());

  document.querySelector('[data-settings-tab="language"]')?.addEventListener("click", () => void load());
  // quando a interface muda de idioma, o texto montado por JavaScript também precisa acompanhar
  I18N.onChange(() => {
    refreshLangChips();
    if (current) {
      render();
      void loadMetrics();
    }
  });
  // Leitura silenciosa no início: os selos e o showOriginal precisam das configurações mesmo sem abrir a aba Idioma.
  const bootRefresh = (retries) =>
    call("language.settings.get", {})
      .then((r) => {
        current = r.settings;
        langCfg = current;
        refreshLangChips();
      })
      .catch(() => {
        if (retries > 0) setTimeout(() => bootRefresh(retries - 1), 1500);
      });
  void bootRefresh(3);
  return { load, save };
})();
