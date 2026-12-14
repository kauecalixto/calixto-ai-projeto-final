// Portais: um navegador de verdade dentro do card do canvas.
//
// Cada portal é um `WebContentsView` do processo principal, posicionado por cima do retângulo do card (o renderer manda
// os limites a cada quadro). O conteúdo da web NUNCA roda na janela do app: tem sessão própria (`persist:`), sandbox, sem
// preload, sem permissões (câmera, microfone, localização, notificações, dispositivos), sem downloads, e só navega por
// http/https. O endereço do próprio app (`opencanvas://`), `file:`, `javascript:` etc. são recusados.
//
// A mesma classe executa os pedidos dos agentes (CLI `calixto portal ...`), que chegam do daemon pela ponte
// `portal.request`: navegar, ler a árvore de acessibilidade, clicar e preencher, via Chrome DevTools Protocol.
import { mkdirSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebContentsView, session, shell, type BrowserWindow, type Session, type WebContents } from "electron";

export const PORTAL_PARTITION = "persist:calixto-portal";
const MAX_PORTALS = 12;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const NAV_TIMEOUT_MS = 20_000;
const MAX_AX_NODES = 400;
const MAX_AX_DEPTH = 14;

export interface PortalState {
  id: string;
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  error: string | null;
}

export interface PortalBounds {
  x: number;
  y: number;
  width: number;
  height: number;
  visible: boolean;
  zoom: number;
}

type Emit = (payload: { v: 1; event: string; params: unknown }) => void;

/** Endereço aceito num portal: http/https (ou about:blank). "github.com" vira https; "localhost:3000" vira http. */
export function parsePortalUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let text = raw.trim();
  if (text.length === 0 || text.length > 2048) return null;
  if (text === "about:blank") return text;
  if (/^(localhost|\d{1,3}(?:\.\d{1,3}){3}|\[[0-9a-f:]+\])(?::\d+)?(?:[/?#]|$)/i.test(text)) text = `http://${text}`;
  else if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    // "javascript:alert(1)", "data:...", "file:..." etc. têm esquema sem "//": nunca viram https automaticamente
    if (/^[a-z][a-z0-9+.-]*:/i.test(text)) return null;
    text = `https://${text}`;
  }
  try {
    const url = new URL(text);
    if ((url.protocol !== "http:" && url.protocol !== "https:") || url.hostname.length === 0) return null;
    return url.href;
  } catch {
    return null;
  }
}

function hardenPortalSession(ses: Session): void {
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);
  ses.setDevicePermissionHandler(() => false);
  ses.on("will-download", (event) => event.preventDefault());
}

const num = (v: unknown, min: number, max: number, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;

interface AxRaw {
  nodeId: string;
  parentId?: string;
  childIds?: string[];
  ignored?: boolean;
  role?: { value?: string };
  name?: { value?: unknown };
  value?: { value?: unknown };
}
export interface AxOut {
  role: string;
  name?: string;
  value?: string;
  children?: AxOut[];
}

/** Árvore de acessibilidade enxuta: sem nós ignorados/genéricos (os filhos sobem de nível), no máximo 400 nós. */
export function compactAxTree(nodes: AxRaw[]): AxOut | null {
  if (nodes.length === 0) return null;
  const byId = new Map(nodes.map((n) => [n.nodeId, n]));
  const root = nodes.find((n) => !n.parentId) ?? nodes[0]!;
  let count = 0;
  const walk = (n: AxRaw, depth: number): AxOut[] => {
    if (count >= MAX_AX_NODES || depth > MAX_AX_DEPTH) return [];
    const children = (n.childIds ?? []).flatMap((id) => {
      const child = byId.get(id);
      return child ? walk(child, depth + 1) : [];
    });
    const role = n.role?.value ?? "";
    const name = String(n.name?.value ?? "").trim();
    const skip = n.ignored === true || role === "none" || role === "generic" || role === "InlineTextBox" || (role === "StaticText" && name === "");
    if (skip) return children;
    count++;
    const out: AxOut = { role };
    if (name) out.name = name.slice(0, 200);
    const value = n.value?.value;
    if (value !== undefined && value !== "") out.value = String(value).slice(0, 200);
    if (children.length > 0) out.children = children;
    return [out];
  };
  const tree = walk(root, 0);
  return tree[0] ?? { role: root.role?.value ?? "RootWebArea", children: tree.slice(1) };
}

interface PortalEntry {
  view: WebContentsView;
  title: string;
  status: number;
  error: string | null;
  debuggerAttached: boolean;
  /** Console, exceções e falhas de rede da página (anel de 200 linhas), para os testes de QA dos agentes. */
  logs: string[];
  observing: boolean;
  requests: Map<string, string>;
}

const MAX_LOGS = 200;
const MAX_TEXT_CHARS = 30_000;
const MAX_EVAL_CHARS = 20_000;
const MAX_WAIT_MS = 25_000;
const SHOTS_DIR = join(tmpdir(), "calixto-portal-shots");
const MAX_SHOTS = 20;

/** Teclas que um agente pode apertar (`portal press`). Letras e números avulsos entram como texto digitado. */
const KEYS: Record<string, { key: string; code: string; vk: number; text?: string }> = {
  enter: { key: "Enter", code: "Enter", vk: 13, text: "\r" },
  tab: { key: "Tab", code: "Tab", vk: 9 },
  escape: { key: "Escape", code: "Escape", vk: 27 },
  esc: { key: "Escape", code: "Escape", vk: 27 },
  backspace: { key: "Backspace", code: "Backspace", vk: 8 },
  delete: { key: "Delete", code: "Delete", vk: 46 },
  space: { key: " ", code: "Space", vk: 32, text: " " },
  arrowleft: { key: "ArrowLeft", code: "ArrowLeft", vk: 37 },
  arrowup: { key: "ArrowUp", code: "ArrowUp", vk: 38 },
  arrowright: { key: "ArrowRight", code: "ArrowRight", vk: 39 },
  arrowdown: { key: "ArrowDown", code: "ArrowDown", vk: 40 },
  home: { key: "Home", code: "Home", vk: 36 },
  end: { key: "End", code: "End", vk: 35 },
  pageup: { key: "PageUp", code: "PageUp", vk: 33 },
  pagedown: { key: "PageDown", code: "PageDown", vk: 34 },
};

// Scripts que rodam DENTRO da página (via CDP). Sem acesso ao app: a página é isolada e sem preload.
const SELECTOR_FN = String.raw`
const esc = (s) => CSS.escape(s);
const unique = (q) => { try { return document.querySelectorAll(q).length === 1; } catch { return false; } };
const selectorOf = (el) => {
  if (el.id && unique("#" + esc(el.id))) return "#" + esc(el.id);
  for (const a of ["data-testid", "data-test", "name", "aria-label"]) {
    const v = el.getAttribute(a);
    if (v) { const q = el.tagName.toLowerCase() + "[" + a + "=" + JSON.stringify(v) + "]"; if (unique(q)) return q; }
  }
  const parts = [];
  for (let n = el; n && n.nodeType === 1 && n !== document.documentElement; n = n.parentElement) {
    if (n.id && unique("#" + esc(n.id))) { parts.unshift("#" + esc(n.id)); break; }
    let p = n.tagName.toLowerCase();
    const same = n.parentElement ? [...n.parentElement.children].filter((c) => c.tagName === n.tagName) : [];
    if (same.length > 1) p += ":nth-of-type(" + (same.indexOf(n) + 1) + ")";
    parts.unshift(p);
  }
  return parts.join(" > ");
};
const visible = (el) => {
  const r = el.getBoundingClientRect();
  const s = getComputedStyle(el);
  return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
};
const INTERACTIVE = "a[href],button,input,select,textarea,summary,[role=button],[role=link],[role=checkbox],[role=tab],[role=menuitem],[role=option],[contenteditable=true],[onclick]";
const labelOf = (el) => (el.innerText || el.value || el.getAttribute("aria-label") || el.title || el.placeholder || "").trim().replace(/\s+/g, " ");
`;
const ELEMENTS_JS = String.raw`(() => { ${SELECTOR_FN}
  return [...document.querySelectorAll(INTERACTIVE)].filter(visible).slice(0, 150).map((el) => ({
    selector: selectorOf(el), tag: el.tagName.toLowerCase(), type: el.type || undefined, role: el.getAttribute("role") || undefined,
    text: labelOf(el).slice(0, 80), href: el.href || undefined, name: el.name || undefined, placeholder: el.placeholder || undefined, disabled: el.disabled || undefined,
  }));
})()`;
const LINKS_JS = String.raw`(() => { const seen = new Set(); const out = [];
  for (const a of document.querySelectorAll("a[href]")) {
    const href = a.href; if (!/^https?:/i.test(href) || seen.has(href)) continue; seen.add(href);
    out.push({ text: (a.innerText || a.getAttribute("aria-label") || "").trim().replace(/\s+/g, " ").slice(0, 120), href });
    if (out.length >= 200) break;
  }
  return out; })()`;
const textJs = (selector: string) =>
  String.raw`(() => { const el = ${selector ? `document.querySelector(${JSON.stringify(selector)})` : "document.body"}; if (!el) return { missing: true }; return { text: (el.innerText || "").replace(/\n{3,}/g, "\n\n").trim() }; })()`;
const findByTextJs = (text: string) =>
  String.raw`(() => { ${SELECTOR_FN}
  const want = ${JSON.stringify(text)}.toLowerCase().trim();
  const all = [...document.querySelectorAll(INTERACTIVE)].filter(visible);
  const hit = all.find((el) => labelOf(el).toLowerCase() === want) || all.find((el) => labelOf(el).toLowerCase().includes(want));
  if (!hit) return null;
  hit.setAttribute("data-oc-target", "1");
  return true; })()`;

export class PortalManager {
  #win: BrowserWindow;
  #emit: Emit;
  #views = new Map<string, PortalEntry>();
  #hardened = false;

  constructor(win: BrowserWindow, emit: Emit) {
    this.#win = win;
    this.#emit = emit;
  }

  get size(): number {
    return this.#views.size;
  }

  has(id: string): boolean {
    return this.#views.has(id);
  }

  #ensure(id: string): PortalEntry {
    const existing = this.#views.get(id);
    if (existing) return existing;
    if (!ID.test(id)) throw new Error("id de portal inválido");
    if (this.#views.size >= MAX_PORTALS) throw new Error(`no máximo ${MAX_PORTALS} portais abertos ao mesmo tempo`);
    const ses = session.fromPartition(PORTAL_PARTITION);
    if (!this.#hardened) {
      hardenPortalSession(ses);
      this.#hardened = true;
    }
    const view = new WebContentsView({
      webPreferences: { partition: PORTAL_PARTITION, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, spellcheck: false },
    });
    view.setBackgroundColor("#ffffff");
    view.setVisible(false);
    view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
    this.#win.contentView.addChildView(view);
    const entry: PortalEntry = { view, title: "", status: 0, error: null, debuggerAttached: false, logs: [], observing: false, requests: new Map() };
    this.#views.set(id, entry);
    this.#wire(id, entry);
    return entry;
  }

  #wire(id: string, entry: PortalEntry): void {
    const wc = entry.view.webContents;
    wc.setWindowOpenHandler(({ url }) => {
      // Links que abririam outra janela navegam no próprio portal (se forem http/https); nada abre janela nova.
      const target = parsePortalUrl(url);
      if (target) void wc.loadURL(target).catch(() => undefined);
      return { action: "deny" };
    });
    const keepToWeb = (event: { preventDefault(): void }, url: string) => {
      if (parsePortalUrl(url) === null && url !== "about:blank") event.preventDefault();
    };
    wc.on("will-navigate", keepToWeb);
    wc.on("will-redirect", keepToWeb);
    wc.on("will-attach-webview", (event) => event.preventDefault());
    const push = () => this.#emit({ v: 1, event: "portal.state", params: this.#state(id, entry) });
    wc.on("did-start-loading", () => {
      entry.error = null;
      push();
    });
    wc.on("did-stop-loading", push);
    wc.on("did-navigate", (_e, _url, httpResponseCode) => {
      entry.status = httpResponseCode;
      push();
    });
    wc.on("did-navigate-in-page", push);
    wc.on("page-title-updated", (_e, title) => {
      entry.title = title;
      push();
    });
    wc.on("did-fail-load", (_e, errorCode, description, _validatedUrl, isMainFrame) => {
      if (!isMainFrame || errorCode === -3) return; // -3 = carregamento cancelado pelo próprio usuário
      entry.error = `${description} (${errorCode})`;
      push();
    });
    wc.on("render-process-gone", (_e, details) => {
      entry.error = `a página parou de responder (${details.reason})`;
      push();
    });
  }

  #state(id: string, entry: PortalEntry): PortalState {
    const wc = entry.view.webContents;
    return {
      id,
      url: wc.getURL(),
      title: entry.title || wc.getTitle(),
      loading: wc.isLoading(),
      canGoBack: wc.navigationHistory.canGoBack(),
      canGoForward: wc.navigationHistory.canGoForward(),
      error: entry.error,
    };
  }

  state(id: string): PortalState | null {
    const entry = this.#views.get(id);
    return entry ? this.#state(id, entry) : null;
  }

  open(id: string, url?: string): PortalState {
    const entry = this.#ensure(id);
    if (url !== undefined && url !== "") {
      const target = parsePortalUrl(url);
      if (target === null) throw new Error("Endereço inválido: use http:// ou https://");
      if (entry.view.webContents.getURL() !== target) void entry.view.webContents.loadURL(target).catch(() => undefined);
    }
    return this.#state(id, entry);
  }

  /** Posição/tamanho (em pixels da janela), visibilidade e zoom do conteúdo. Com `snapshot`, devolve uma imagem do que estava visível. */
  async setBounds(id: string, b: Partial<PortalBounds>, snapshot = false): Promise<string | null> {
    const entry = this.#views.get(id);
    if (!entry) return null;
    let image: string | null = null;
    const visible = b.visible === true;
    if (!visible && snapshot) image = await this.#capture(entry);
    let width = Math.round(num(b.width, 0, 8192, 0));
    let height = Math.round(num(b.height, 0, 8192, 0));
    const shown = visible && width > 1 && height > 1;
    if (width <= 1 || height <= 1) {
      // card escondido/recolhido: a página mantém o último tamanho de layout (ou 1024x768), senão o agente não consegue ler nem clicar nela
      const last = entry.view.getBounds();
      width = last.width > 1 ? last.width : 1024;
      height = last.height > 1 ? last.height : 768;
    }
    entry.view.setBounds({ x: Math.round(num(b.x, -16384, 16384, 0)), y: Math.round(num(b.y, -16384, 16384, 0)), width, height });
    entry.view.setVisible(shown);
    const zoom = num(b.zoom, 0.25, 3, 1);
    if (Math.abs(entry.view.webContents.getZoomFactor() - zoom) > 0.001) entry.view.webContents.setZoomFactor(zoom);
    return image;
  }

  async #capture(entry: PortalEntry): Promise<string | null> {
    try {
      const wc = entry.view.webContents;
      if (wc.isDestroyed() || wc.getURL() === "") return null;
      const image = await wc.capturePage();
      if (image.isEmpty()) return null;
      const { width } = image.getSize();
      const small = width > 720 ? image.resize({ width: 720 }) : image;
      return `data:image/jpeg;base64,${small.toJPEG(70).toString("base64")}`;
    } catch {
      return null;
    }
  }

  back(id: string): void {
    const wc = this.#views.get(id)?.view.webContents;
    if (wc?.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
  }

  forward(id: string): void {
    const wc = this.#views.get(id)?.view.webContents;
    if (wc?.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
  }

  reload(id: string): void {
    const wc = this.#views.get(id)?.view.webContents;
    if (wc && wc.getURL() !== "") wc.reload();
  }

  stop(id: string): void {
    this.#views.get(id)?.view.webContents.stop();
  }

  /** Abre a página atual no navegador padrão do Windows (só http/https). */
  openExternal(id: string): boolean {
    const url = this.#views.get(id)?.view.webContents.getURL() ?? "";
    if (parsePortalUrl(url) === null || url === "about:blank") return false;
    void shell.openExternal(url);
    return true;
  }

  close(id: string): void {
    const entry = this.#views.get(id);
    if (!entry) return;
    this.#views.delete(id);
    try {
      if (entry.debuggerAttached && entry.view.webContents.debugger.isAttached()) entry.view.webContents.debugger.detach();
    } catch {
      // já destruído
    }
    try {
      this.#win.contentView.removeChildView(entry.view);
    } catch {
      // janela já fechando
    }
    if (!entry.view.webContents.isDestroyed()) entry.view.webContents.close();
  }

  /** Mantém só os portais da lista (troca de projeto ou nó apagado). */
  keepOnly(ids: Iterable<string>): void {
    const keep = new Set(ids);
    for (const id of [...this.#views.keys()]) if (!keep.has(id)) this.close(id);
  }

  closeAll(): void {
    for (const id of [...this.#views.keys()]) this.close(id);
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Automação (pedidos dos agentes): navegar, ler a árvore de acessibilidade, clicar e preencher
  // ---------------------------------------------------------------------------------------------------------------

  async navigate(id: string, rawUrl: string): Promise<{ url: string; title: string; status: number }> {
    const target = parsePortalUrl(rawUrl);
    if (target === null) throw new Error("Endereço inválido: use http:// ou https://");
    const entry = this.#ensure(id);
    const wc = entry.view.webContents;
    // O console e a rede da página registram desde o carregamento. Num portal que ainda não tem página o depurador só
    // responde depois da primeira navegação: esperar sem limite travava o `navigate` (por isso o limite de 1 s).
    await Promise.race([this.#cdp(entry).catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 1000))]);
    entry.logs.length = 0;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error("a página demorou mais de 20 s para carregar"));
      }, NAV_TIMEOUT_MS);
      const done = () => {
        cleanup();
        resolve();
      };
      const failed = (_e: unknown, code: number, description: string, _u: string, isMainFrame: boolean) => {
        if (!isMainFrame || code === -3) return;
        cleanup();
        reject(new Error(`não foi possível abrir a página: ${description} (${code})`));
      };
      const cleanup = () => {
        clearTimeout(timer);
        wc.removeListener("did-stop-loading", done);
        wc.removeListener("did-fail-load", failed);
      };
      wc.on("did-stop-loading", done);
      wc.on("did-fail-load", failed);
      wc.loadURL(target).catch(() => undefined); // o erro chega por did-fail-load
    });
    return { url: wc.getURL(), title: entry.title || wc.getTitle(), status: entry.status };
  }

  async #cdp(entry: PortalEntry): Promise<WebContents["debugger"]> {
    const dbg = entry.view.webContents.debugger;
    if (!dbg.isAttached()) {
      dbg.attach("1.3");
      entry.debuggerAttached = true;
      entry.observing = false;
    }
    if (!entry.observing) {
      entry.observing = true;
      await this.#observe(entry, dbg);
    }
    return dbg;
  }

  /** Guarda o que o QA precisa ver: console da página, exceções e requisições que falharam ou voltaram com erro HTTP. */
  async #observe(entry: PortalEntry, dbg: WebContents["debugger"]): Promise<void> {
    const log = (line: string) => {
      entry.logs.push(line.slice(0, 600));
      if (entry.logs.length > MAX_LOGS) entry.logs.shift();
    };
    dbg.on("message", (_event, method, params: Record<string, any>) => {
      switch (method) {
        case "Runtime.consoleAPICalled":
          log(`console.${params["type"]}: ${(params["args"] ?? []).map((a: { value?: unknown; description?: string }) => String(a.value ?? a.description ?? "")).join(" ")}`);
          break;
        case "Runtime.exceptionThrown":
          log(`exceção: ${params["exceptionDetails"]?.exception?.description ?? params["exceptionDetails"]?.text ?? "erro"}`);
          break;
        case "Log.entryAdded":
          if (params["entry"]?.level === "error" || params["entry"]?.level === "warning") log(`${params["entry"].level}: ${params["entry"].text} ${params["entry"].url ?? ""}`.trim());
          break;
        case "Network.requestWillBeSent":
          if (entry.requests.size > 500) entry.requests.clear();
          entry.requests.set(String(params["requestId"]), String(params["request"]?.url ?? ""));
          break;
        case "Network.responseReceived":
          if (Number(params["response"]?.status) >= 400) log(`HTTP ${params["response"].status}: ${params["response"].url}`);
          break;
        case "Network.loadingFailed":
          if (!params["canceled"]) log(`falha de rede: ${params["errorText"]} ${entry.requests.get(String(params["requestId"])) ?? ""}`.trim());
          break;
      }
    });
    try {
      await dbg.sendCommand("Runtime.enable");
      await dbg.sendCommand("Log.enable");
      await dbg.sendCommand("Network.enable", { maxTotalBufferSize: 1_000_000, maxResourceBufferSize: 100_000 });
    } catch {
      // sem observação: os comandos continuam funcionando
    }
  }

  async accessibilityTree(id: string): Promise<{ url: string; title: string; tree: AxOut | null }> {
    const entry = this.#views.get(id);
    if (!entry || entry.view.webContents.getURL() === "") throw new Error("este portal ainda não abriu nenhuma página");
    const dbg = await this.#cdp(entry);
    await dbg.sendCommand("Accessibility.enable");
    const { nodes } = (await dbg.sendCommand("Accessibility.getFullAXTree")) as { nodes: AxRaw[] };
    const wc = entry.view.webContents;
    return { url: wc.getURL(), title: entry.title || wc.getTitle(), tree: compactAxTree(nodes ?? []) };
  }

  async #nodeCenter(dbg: WebContents["debugger"], selector: string): Promise<{ nodeId: number; x: number; y: number }> {
    await dbg.sendCommand("DOM.enable");
    const { root } = (await dbg.sendCommand("DOM.getDocument", { depth: 0 })) as { root: { nodeId: number } };
    const { nodeId } = (await dbg.sendCommand("DOM.querySelector", { nodeId: root.nodeId, selector })) as { nodeId: number };
    if (!nodeId) throw new Error(`nenhum elemento encontrado para "${selector}" (iframes não são suportados)`);
    await dbg.sendCommand("DOM.scrollIntoViewIfNeeded", { nodeId }).catch(() => undefined);
    const { model } = (await dbg.sendCommand("DOM.getBoxModel", { nodeId })) as { model: { content: number[] } };
    const q = model.content; // 4 cantos (x,y) do conteúdo
    return { nodeId, x: (q[0]! + q[2]! + q[4]! + q[6]!) / 4, y: (q[1]! + q[3]! + q[5]! + q[7]!) / 4 };
  }

  async click(id: string, selector: string): Promise<string> {
    const entry = this.#views.get(id);
    if (!entry) throw new Error("portal não está aberto");
    const dbg = await this.#cdp(entry);
    const { x, y } = await this.#nodeCenter(dbg, selector);
    const base = { x, y, button: "left", clickCount: 1 } as const;
    await dbg.sendCommand("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await dbg.sendCommand("Input.dispatchMouseEvent", { type: "mousePressed", ...base });
    await dbg.sendCommand("Input.dispatchMouseEvent", { type: "mouseReleased", ...base });
    return `clicou em ${selector}`;
  }

  async fill(id: string, selector: string, value: string): Promise<string> {
    const entry = this.#views.get(id);
    if (!entry) throw new Error("portal não está aberto");
    const dbg = await this.#cdp(entry);
    const { nodeId } = await this.#nodeCenter(dbg, selector);
    const { object } = (await dbg.sendCommand("DOM.resolveNode", { nodeId })) as { object: { objectId: string } };
    await dbg.sendCommand("Runtime.callFunctionOn", {
      objectId: object.objectId,
      functionDeclaration: "function(){ this.focus(); if (typeof this.select === 'function') this.select(); }",
    });
    await dbg.sendCommand("Input.insertText", { text: value });
    return `preencheu ${selector}`;
  }

  #page(id: string): { entry: PortalEntry; wc: WebContents } {
    const entry = this.#views.get(id);
    if (!entry || entry.view.webContents.getURL() === "") throw new Error("este portal ainda não abriu nenhuma página");
    return { entry, wc: entry.view.webContents };
  }

  async #evaluate(entry: PortalEntry, expression: string, timeout = 10_000): Promise<unknown> {
    const dbg = await this.#cdp(entry);
    const res = (await dbg.sendCommand("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, timeout })) as {
      result?: { value?: unknown };
      exceptionDetails?: { text?: string; exception?: { description?: string } };
    };
    if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text ?? "erro ao executar na página");
    return res.result?.value;
  }

  /** Clica no primeiro elemento clicável visível cujo texto (ou aria-label) é `text`: o agente não precisa descobrir o seletor CSS. */
  async clickText(id: string, text: string): Promise<string> {
    const { entry } = this.#page(id);
    if (!(await this.#evaluate(entry, findByTextJs(text)))) throw new Error(`nenhum elemento clicável com o texto "${text}" (use "portal elements" para ver o que existe)`);
    try {
      await this.click(id, '[data-oc-target="1"]');
    } finally {
      await this.#evaluate(entry, 'document.querySelectorAll("[data-oc-target]").forEach((e) => e.removeAttribute("data-oc-target"))').catch(() => undefined);
    }
    return `clicou em "${text}"`;
  }

  async press(id: string, rawKey: string): Promise<string> {
    const { entry } = this.#page(id);
    const dbg = await this.#cdp(entry);
    const def = KEYS[rawKey.toLowerCase()];
    if (def) {
      const base = { key: def.key, code: def.code, windowsVirtualKeyCode: def.vk, nativeVirtualKeyCode: def.vk };
      await dbg.sendCommand("Input.dispatchKeyEvent", { type: def.text ? "keyDown" : "rawKeyDown", ...base, ...(def.text ? { text: def.text } : {}) });
      await dbg.sendCommand("Input.dispatchKeyEvent", { type: "keyUp", ...base });
    } else if (Array.from(rawKey).length === 1) {
      await dbg.sendCommand("Input.dispatchKeyEvent", { type: "keyDown", key: rawKey, text: rawKey });
      await dbg.sendCommand("Input.dispatchKeyEvent", { type: "keyUp", key: rawKey });
    } else {
      throw new Error(`tecla desconhecida "${rawKey}". Use: ${Object.keys(KEYS).join(", ")} ou um caractere`);
    }
    return `apertou ${rawKey}`;
  }

  async scroll(id: string, where: string): Promise<{ message: string; data: unknown }> {
    const { entry } = this.#page(id);
    const amount = Number(where);
    let script: string | null;
    if (where === "top") script = "window.scrollTo(0, 0)";
    else if (where === "bottom") script = "window.scrollTo(0, document.documentElement.scrollHeight)";
    else if (where === "up") script = "window.scrollBy(0, -Math.round(window.innerHeight * 0.85))";
    else if (where === "down" || where === "") script = "window.scrollBy(0, Math.round(window.innerHeight * 0.85))";
    else if (Number.isFinite(amount)) script = `window.scrollBy(0, ${Math.round(amount)})`;
    else script = null;
    if (script === null) throw new Error('use "up", "down", "top", "bottom" ou um número de pixels');
    const data = await this.#evaluate(entry, `(() => { ${script}; return { y: Math.round(window.scrollY), height: document.documentElement.scrollHeight, viewport: window.innerHeight }; })()`);
    return { message: "rolou a página", data };
  }

  /** Espera um elemento (seletor CSS) ou um texto aparecer na página, até `timeoutMs` (no máximo 25 s). */
  async wait(id: string, selector: string, text: string, timeoutMs: number): Promise<string> {
    const { entry } = this.#page(id);
    if (!selector && !text) throw new Error("informe o seletor ou o texto a esperar");
    const limit = Math.min(MAX_WAIT_MS, Math.max(200, Math.round(timeoutMs || 10_000)));
    const probe = selector
      ? `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; })()`
      : `((document.body && document.body.innerText) || "").toLowerCase().includes(${JSON.stringify(text.toLowerCase())})`;
    const deadline = Date.now() + limit;
    for (;;) {
      if ((await this.#evaluate(entry, probe, 5_000).catch(() => false)) === true) return selector ? `${selector} apareceu` : `o texto "${text}" apareceu`;
      if (Date.now() > deadline) throw new Error(`${selector ? `o elemento ${selector}` : `o texto "${text}"`} não apareceu em ${Math.round(limit / 1000)} s`);
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }

  /** Executa uma expressão JavaScript na página e devolve o resultado (JSON, até 20 mil caracteres). */
  async evaluate(id: string, expression: string): Promise<unknown> {
    const { entry } = this.#page(id);
    const value = await this.#evaluate(entry, expression);
    const json = JSON.stringify(value === undefined ? null : value);
    if (json.length > MAX_EVAL_CHARS) return { truncated: true, json: json.slice(0, MAX_EVAL_CHARS) };
    return value === undefined ? null : value;
  }

  async readText(id: string, selector: string): Promise<{ url: string; title: string; text: string; truncated: boolean }> {
    const { entry, wc } = this.#page(id);
    const out = (await this.#evaluate(entry, textJs(selector))) as { missing?: boolean; text?: string };
    if (out.missing) throw new Error(`nenhum elemento encontrado para "${selector}"`);
    const full = out.text ?? "";
    return { url: wc.getURL(), title: entry.title || wc.getTitle(), text: full.slice(0, MAX_TEXT_CHARS), truncated: full.length > MAX_TEXT_CHARS };
  }

  async elements(id: string): Promise<{ url: string; elements: unknown }> {
    const { entry, wc } = this.#page(id);
    return { url: wc.getURL(), elements: await this.#evaluate(entry, ELEMENTS_JS) };
  }

  async links(id: string): Promise<{ url: string; links: unknown }> {
    const { entry, wc } = this.#page(id);
    return { url: wc.getURL(), links: await this.#evaluate(entry, LINKS_JS) };
  }

  consoleLogs(id: string, clear: boolean): { url: string; logs: string[] } {
    const { entry, wc } = this.#page(id);
    const logs = [...entry.logs];
    if (clear) entry.logs.length = 0;
    return { url: wc.getURL(), logs };
  }

  /** Imagem do que a página mostra, gravada numa pasta temporária (o agente abre o arquivo): não passa pelo limite de mensagem do daemon. */
  async screenshot(id: string, fullPage: boolean): Promise<{ path: string; width: number; height: number; url: string }> {
    const { entry, wc } = this.#page(id);
    const dbg = await this.#cdp(entry);
    const metrics = (await dbg.sendCommand("Page.getLayoutMetrics")) as { cssVisualViewport?: { clientWidth: number; clientHeight: number } };
    const tiny = (metrics.cssVisualViewport?.clientWidth ?? 0) < 320 || (metrics.cssVisualViewport?.clientHeight ?? 0) < 240;
    if (tiny) await dbg.sendCommand("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    try {
      const shot = (await dbg.sendCommand("Page.captureScreenshot", { format: "png", captureBeyondViewport: fullPage })) as { data: string };
      mkdirSync(SHOTS_DIR, { recursive: true });
      const path = join(SHOTS_DIR, `portal-${id.slice(0, 8)}-${Date.now()}.png`);
      writeFileSync(path, Buffer.from(shot.data, "base64"));
      for (const old of readdirSync(SHOTS_DIR).sort().slice(0, -MAX_SHOTS)) {
        try {
          unlinkSync(join(SHOTS_DIR, old));
        } catch {
          // já removida
        }
      }
      const size = [entry.view.getBounds().width, entry.view.getBounds().height];
      return { path, width: tiny ? 1280 : size[0]!, height: tiny ? 800 : size[1]!, url: wc.getURL() };
    } finally {
      if (tiny) await dbg.sendCommand("Emulation.clearDeviceMetricsOverride").catch(() => undefined);
    }
  }
}
