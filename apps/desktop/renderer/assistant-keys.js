/*
 * Chaves do Assistente (aba "Idiomas" das configurações).
 *
 * Esta tela NÃO guarda nada por conta própria: usa os métodos `account.*` do daemon, que já gravam a chave
 * criptografada (DPAPI no Windows) e a entregam ao `agent.loop`. Regras:
 *   1. A chave só existe no campo de senha até clicar em Salvar; depois o campo é limpo e a chave NUNCA volta para a tela
 *      (a lista de contas devolve só uma dica "••••" + 4 últimos caracteres).
 *   2. A chave nunca vai para o console, para mensagens de erro nem para o DOM fora do campo.
 *   3. Cada provedor tem no máximo uma conta "Assistente"; salvar de novo substitui a anterior.
 */

export const KEY_PROVIDERS = Object.freeze(["nvidia", "groq", "google"]);
export const ACCOUNT_NAME = "Assistente";
/** Limite generoso: nenhuma chave real passa disso; evita colar um texto qualquer por engano. */
export const MAX_KEY_CHARS = 400;

/** Mostra só os 4 últimos caracteres; o daemon já devolve a dica mascarada. */
const hintOf = (nonSecretId) => {
  const tail = String(nonSecretId ?? "").slice(-4);
  return tail ? `••••${tail}` : "••••";
};

/**
 * @param {object} deps
 * @param {ParentNode} deps.root
 * @param {(method: string, params?: object) => Promise<any>} deps.call
 * @param {(source: string, params?: object) => string} deps.tr
 */
export function createKeyManager({ root, call, tr }) {
  const q = (testId) => root.querySelector(`[data-testid="${testId}"]`);
  const rows = KEY_PROVIDERS.map((provider) => ({
    provider,
    input: q(`apikey-${provider}`),
    save: q(`apikey-save-${provider}`),
    remove: q(`apikey-remove-${provider}`),
    status: q(`apikey-status-${provider}`),
  }));
  /** @type {Map<string, {kind: string, params?: object}>} último estado mostrado, para refazer o texto ao trocar de idioma */
  const shown = new Map();

  const show = (row, kind, params) => {
    shown.set(row.provider, { kind, params });
    row.status.dataset.state = kind;
    row.status.textContent = {
      none: tr("Sem chave"),
      saved: tr("Chave salva ({hint})", params),
      removed: tr("Chave removida."),
      empty: tr("Cole a chave antes de salvar."),
      invalid: tr("A chave parece inválida (tem espaço ou é longa demais)."),
      error: tr("Não foi possível salvar a chave ({code}).", params),
    }[kind];
  };

  const mine = async (provider) => (await call("account.list", { provider })).filter((a) => a.name === ACCOUNT_NAME && a.authType === "api_key");

  async function refresh() {
    for (const row of rows) {
      try {
        const [active] = (await mine(row.provider)).filter((a) => a.active);
        if (active) show(row, "saved", { hint: hintOf(active.nonSecretId) });
        else show(row, "none");
        row.remove.disabled = !active;
      } catch (err) {
        show(row, "error", { code: err?.code ?? "?" });
      }
    }
  }

  async function save(row) {
    const key = row.input.value.trim();
    if (!key) return show(row, "empty");
    if (key.length > MAX_KEY_CHARS || /\s/.test(key)) return show(row, "invalid");
    row.save.disabled = true;
    try {
      // Cria a nova antes de apagar as antigas: se a criação falhar, a chave que já funcionava continua.
      const old = await mine(row.provider);
      await call("account.create", { name: ACCOUNT_NAME, provider: row.provider, authType: "api_key", apiKey: key, active: true });
      for (const account of old) await call("account.delete", { id: account.id });
      row.input.value = "";
      await refresh();
    } catch (err) {
      show(row, "error", { code: err?.code ?? "?" });
    } finally {
      row.save.disabled = false;
    }
  }

  async function remove(row) {
    row.remove.disabled = true;
    try {
      for (const account of await mine(row.provider)) await call("account.delete", { id: account.id });
      await refresh();
      show(row, "removed");
    } catch (err) {
      show(row, "error", { code: err?.code ?? "?" });
    }
  }

  for (const row of rows) {
    row.save.addEventListener("click", () => void save(row));
    row.remove.addEventListener("click", () => void remove(row));
    row.input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        void save(row);
      }
    });
  }

  return {
    refresh,
    /** Reescreve o último texto mostrado (troca de idioma). */
    relabel() {
      for (const row of rows) {
        const last = shown.get(row.provider);
        if (last) show(row, last.kind, last.params);
      }
    },
  };
}
