/*
 * Painel do Assistente: conversa com o `agent.loop` do daemon.
 *
 * Esta tela NÃO tem lógica de agente. Ela só manda `{ workspaceId, prompt, providers? }` pelo mesmo caminho de todo o
 * app (preload -> main valida com o contrato -> daemon) e mostra o que voltou. Tudo o que importa para a segurança
 * continua no daemon: ferramentas somente leitura presas à pasta do projeto, máscara de segredos, limite de turnos e
 * de chamadas. Aqui valem três regras:
 *   1. O workspace vem sempre de `getActiveId()` (o que o usuário selecionou); a tela não tem campo de pasta nem de caminho.
 *   2. Todo texto que veio do agente ou das ferramentas entra na página por `textContent`, nunca como HTML.
 *   3. Erros viram uma frase curta com o código; nada de pilha de erro.
 */

export const MAX_PROMPT_CHARS = 4000;
const MAX_SHOWN_CHARS = 600;
/** Valores aceitos no seletor; qualquer outro vira "automático" (o daemon também valida). */
export const PROVIDER_CHOICES = Object.freeze({ auto: null, nvidia: ["nvidia"], groq: ["groq"], google: ["google"] });

const clip = (value, max = MAX_SHOWN_CHARS) => {
  const text = String(value ?? "");
  return text.length > max ? `${text.slice(0, max)}…` : text;
};

/** Troca **negrito** por <strong> montado via DOM (o resto continua texto puro; nunca HTML vindo do agente). */
function richText(text) {
  const frag = document.createDocumentFragment();
  const parts = String(text).split(/\*\*([^*\n]+)\*\*/g);
  parts.forEach((part, i) => {
    if (i % 2 === 1) frag.append(el("strong", undefined, part));
    else if (part) frag.append(document.createTextNode(part));
  });
  return frag;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * @param {object} deps
 * @param {HTMLElement} deps.root        o <aside> do painel (a estrutura fixa vem do index.html)
 * @param {(method: string, params?: object) => Promise<any>} deps.call   mesma função `call` do app (lança erro com .code)
 * @param {(source: string, params?: object) => string} deps.tr           tradução de texto montado em JavaScript
 * @param {() => string | null} deps.getActiveId                          workspace selecionado pelo usuário
 */
export function createAssistant({ root, call, tr, getActiveId }) {
  const q = (testId) => root.querySelector(`[data-testid="${testId}"]`);
  const ui = {
    messages: q("assistant-messages"),
    form: q("assistant-form"),
    input: q("assistant-input"),
    send: q("assistant-send"),
    cancel: q("assistant-cancel"),
    clear: q("assistant-clear"),
    notice: q("assistant-notice"),
    status: q("assistant-status"),
    model: q("assistant-model"),
    provider: q("assistant-provider"),
  };
  /** Histórico por workspace, só na memória desta sessão. */
  const history = new Map();
  let busy = false;
  let running = null; // { id, runId, cancelling } da pergunta em andamento
  let ready = false; // há workspace válido com pasta
  let lastModel = "";
  let notice = null; // { key, params } do aviso atual, para escrever de novo ao trocar de idioma

  const listFor = (id) => {
    if (!history.has(id)) history.set(id, []);
    return history.get(id);
  };

  function setNotice(next) {
    notice = next;
    ui.notice.textContent = next ? tr(next.key, next.params) : "";
    ui.notice.hidden = !next;
    ui.notice.dataset.kind = next?.kind ?? "";
  }

  function applyEnabled() {
    const enabled = ready && !busy;
    ui.input.disabled = !enabled;
    ui.send.disabled = !enabled;
    ui.provider.disabled = busy;
    ui.clear.disabled = busy || !ready;
    ui.form.toggleAttribute("aria-busy", busy);
    root.dataset.busy = busy ? "true" : "false";
    ui.status.textContent = busy ? tr(running?.cancelling ? "Cancelando…" : "Pensando…") : "";
    ui.cancel.hidden = !busy;
    ui.cancel.disabled = !busy || Boolean(running?.cancelling);
  }

  function renderModel() {
    ui.model.textContent = lastModel ? tr("Modelo: {model}", { model: lastModel }) : "";
    ui.model.dataset.model = lastModel;
  }

  function toolItem(entry) {
    const li = el("li", "assistant-tool");
    li.dataset.ok = entry.ok ? "true" : "false";
    li.dataset.tool = String(entry.tool);
    li.append(el("b", "assistant-tool-name", String(entry.tool)));
    li.append(el("code", "assistant-tool-args", clip(entry.args, 200)));
    li.append(el("span", "assistant-tool-state", entry.ok ? tr("ok") : entry.refusedReason ? tr("recusada: {reason}", { reason: entry.refusedReason }) : tr("falhou")));
    if (entry.injectionSuspected) li.append(el("span", "assistant-tool-warn", tr("⚠ o conteúdo trazia uma ordem suspeita; foi tratado como dado")));
    if (entry.preview) li.append(el("div", "assistant-tool-preview", clip(entry.preview, 300)));
    return li;
  }

  function messageItem(m) {
    const li = el("li", "assistant-msg");
    li.dataset.role = m.role;
    li.append(el("div", "assistant-msg-role", m.role === "user" ? tr("Você") : m.role === "assistant" ? tr("Assistente") : tr("Aviso")));
    const body = el("div", "assistant-msg-body");
    body.append(richText(m.text));
    li.append(body);
    if (m.role === "assistant" && m.tools && m.tools.length) {
      const details = el("details", "assistant-tools");
      details.setAttribute("data-testid", "assistant-tools");
      details.append(el("summary", undefined, tr("Ferramentas usadas ({n})", { n: m.tools.length })));
      const ul = el("ul", "assistant-tool-list");
      for (const t of m.tools) ul.append(toolItem(t));
      details.append(ul);
      li.append(details);
    }
    if (m.switched) {
      const note = el("div", "assistant-switch", tr("Modelo trocado: {from} → {to}", m.switched));
      note.setAttribute("data-testid", "assistant-switch");
      li.append(note);
    }
    return li;
  }

  function render() {
    const id = getActiveId();
    ui.messages.replaceChildren();
    for (const m of id ? listFor(id) : []) ui.messages.append(messageItem(m));
    ui.messages.scrollTop = ui.messages.scrollHeight;
    renderModel();
    applyEnabled();
  }

  /** Confere workspace e pasta do projeto (só leitura). O daemon confere de novo em toda pergunta. */
  async function refresh() {
    const id = getActiveId();
    ready = false;
    if (!id) {
      setNotice({ kind: "warn", key: "Selecione um workspace para conversar com o assistente." });
    } else {
      try {
        const ws = await call("workspace.get", { workspaceId: id });
        const directory = ws?.settings?.directory;
        if (id !== getActiveId()) return; // o usuário já trocou de workspace
        if (typeof directory === "string" && directory.length > 0) {
          ready = true;
          setNotice(null);
        } else {
          setNotice({ kind: "warn", key: "Este projeto ainda não tem uma pasta. Escolha uma pasta para o assistente poder ler os arquivos." });
        }
      } catch (error) {
        setNotice({ kind: "error", key: "Não foi possível verificar o workspace ({code}).", params: { code: error?.code ?? "?" } });
      }
    }
    render();
  }

  function pushMessage(id, message) {
    listFor(id).push(message);
    if (id === getActiveId()) render();
  }

  /** Frase curta para o usuário a partir de um erro do `call` (nunca a pilha). */
  function errorText(error) {
    const code = error?.code ?? "INTERNAL";
    const message = String(error?.message ?? "");
    if (code === "CONNECTION_CLOSED" || code === "TIMEOUT") return tr("Não foi possível falar com o serviço do Calixto ({code}). Feche e abra o aplicativo.", { code });
    if (message.startsWith("NO_PROJECT_DIRECTORY") || message.startsWith("PROJECT_DIRECTORY_MISSING"))
      return tr("Este projeto ainda não tem uma pasta. Escolha uma pasta para o assistente poder ler os arquivos.");
    if (/chave de API/i.test(message)) return tr("Nenhuma chave de API configurada para este provedor. Configure uma conta ou escolha outro provedor.");
    return tr("Erro do assistente ({code}): {message}", { code, message: clip(message, 300) });
  }

  async function ask(rawPrompt) {
    const prompt = String(rawPrompt ?? "").trim();
    const id = getActiveId();
    if (busy || !prompt) return false;
    if (!id) {
      setNotice({ kind: "warn", key: "Selecione um workspace para conversar com o assistente." });
      return false;
    }
    if (prompt.length > MAX_PROMPT_CHARS) {
      pushMessage(id, { role: "notice", text: tr("A pergunta passa de {n} caracteres.", { n: MAX_PROMPT_CHARS }) });
      return false;
    }
    const choice = Object.hasOwn(PROVIDER_CHOICES, ui.provider.value) ? ui.provider.value : "auto";
    const providers = PROVIDER_CHOICES[choice];
    pushMessage(id, { role: "user", text: prompt });
    busy = true;
    running = { id, runId: `ui-${crypto.randomUUID()}`, cancelling: false };
    const run = running;
    applyEnabled();
    try {
      const result = await call("agent.loop", { workspaceId: id, prompt, runId: run.runId, ...(providers ? { providers: [...providers] } : {}) });
      const models = [...new Set(result.models ?? [])];
      const used = models.at(-1) ?? "";
      const switched = models.length > 1 ? { from: models[0], to: models.at(-1) } : used && lastModel && used !== lastModel ? { from: lastModel, to: used } : null;
      if (used) lastModel = used;
      let text = String(result.answer ?? "").trim();
      if (result.status === "cancelled") text = tr("Pergunta cancelada.");
      else if (result.status === "max_turns") text = tr("O assistente não terminou dentro do limite de turnos. Tente uma pergunta mais específica.");
      else if (result.status === "model_error") text = tr("Falha do modelo: {error}", { error: clip(result.error ?? "", 300) });
      else if (!text) text = tr("O assistente não devolveu texto.");
      pushMessage(id, { role: "assistant", text, tools: result.toolLog ?? [], models, switched, status: result.status });
    } catch (error) {
      pushMessage(id, { role: "notice", text: errorText(error), error: true });
    } finally {
      busy = false;
      running = null;
      if (id === getActiveId()) render();
      else applyEnabled();
    }
    return true;
  }

  ui.form.addEventListener("submit", (event) => {
    event.preventDefault();
    const value = ui.input.value;
    if (!value.trim() || busy || !ready) return;
    ui.input.value = "";
    void ask(value);
  });
  ui.input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      ui.form.requestSubmit();
    }
  });
  /** Pede ao daemon para parar a pergunta em andamento (o modelo e as ferramentas param de verdade, não só a tela). */
  async function cancel() {
    if (!busy || !running || running.cancelling) return false;
    running.cancelling = true;
    applyEnabled();
    try {
      await call("agent.cancel", { workspaceId: running.id, runId: running.runId });
    } catch {
      // se o daemon caiu, a própria pergunta em andamento vai terminar com o erro de conexão
    }
    return true;
  }
  ui.cancel.addEventListener("click", () => void cancel());
  // Recarregar/fechar a tela no meio de uma pergunta: o loop no daemon não deve continuar gastando cota até o prazo total.
  window.addEventListener("pagehide", () => void cancel());
  ui.clear.addEventListener("click", () => {
    const id = getActiveId();
    if (!id || busy) return;
    history.delete(id);
    render();
  });

  return {
    refresh,
    ask,
    cancel,
    /** Reescreve os textos montados em JavaScript (troca de idioma). */
    relabel() {
      setNotice(notice);
      render();
    },
    get busy() {
      return busy;
    },
  };
}
