/*
 * Internacionalização da interface do Calixto AI (JavaScript puro, sem dependências).
 *
 * Modelo: o texto em português do HTML é a CHAVE. Para trocar de idioma, cada texto do HTML (e cada title,
 * placeholder e aria-label) é procurado no catálogo; achou, mostra a tradução; não achou, cai para o inglês e,
 * por fim, para o português de origem. O original de cada texto é guardado, então trocar de idioma várias
 * vezes sempre parte do português, nunca de uma tradução.
 *
 * Enquanto o idioma for o português (padrão) o observador não faz nada: o comportamento atual do app não muda.
 *
 * Idioma novo sem mexer na estrutura:  CalixtoI18n.register("ko", { "Configurações": "설정", ... })
 */
(function (root, factory) {
  const locales = typeof module === "object" && module.exports ? require("./locales.js") : root.CalixtoLocales;
  const api = factory(locales);
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.CalixtoI18n = api;
})(typeof self !== "undefined" ? self : this, function (locales) {
  const LANGS = ["pt", "en", "es", "fr", "de", "ja", "zh", "it"];
  const LOCALE_TAG = { pt: "pt-BR", en: "en-US", es: "es-ES", fr: "fr-FR", de: "de-DE", ja: "ja-JP", zh: "zh-CN", it: "it-IT" };
  const NATIVE_NAME = {
    pt: "Português (Brasil)", en: "English", es: "Español", fr: "Français",
    de: "Deutsch", ja: "日本語", zh: "简体中文", it: "Italiano",
  };
  const STORAGE_KEY = "calixto_ui_lang";
  const SOURCE = "pt";
  const FALLBACK = "en";

  const catalog = new Map(Object.entries(locales ? locales.catalog : {})); // texto-fonte → { en, es, ... }
  const extraLangs = new Set();
  let current = SOURCE;
  let touched = false; // já escrevemos alguma tradução na página?
  const listeners = new Set();

  const isSupported = (lang) => LANGS.includes(lang) || extraLangs.has(lang);
  const collapse = (s) => String(s).replace(/\s+/g, " ").trim();

  /** Acrescenta (ou completa) um idioma: map = { "texto em português": "tradução" }. */
  function register(lang, map) {
    if (typeof lang !== "string" || !/^[a-z]{2,3}$/.test(lang) || lang === SOURCE) throw new Error("invalid language code");
    if (!map || typeof map !== "object") throw new Error("map must be an object");
    if (!LANGS.includes(lang)) extraLangs.add(lang);
    for (const [src, text] of Object.entries(map)) {
      if (typeof text !== "string" || !text) continue;
      const row = catalog.get(src) || {};
      row[lang] = text;
      catalog.set(src, row);
    }
    catalogVersion++;
    dynCache.clear();
  }

  /** Tradução de um texto-fonte. Fallback: idioma escolhido → inglês → português de origem. */
  function lookup(source, lang) {
    if (lang === SOURCE) return source;
    const row = catalog.get(source);
    if (!row) return source;
    return row[lang] || row[FALLBACK] || source;
  }

  // ---------------------------------------------------------------- padrões com variáveis
  // Uma chave como "erro ao criar terminal ({code})" casa com o texto JÁ MONTADO pelo app ("erro ao criar terminal
  // (LIMIT_EXCEEDED)") e devolve a tradução com o valor encaixado. Assim os pontos de chamada não precisam mudar.
  let patterns = null;
  let patternVersion = -1;
  let catalogVersion = 0;
  const dynCache = new Map(); // texto → { key, values } | null (limitado)

  function buildPatterns() {
    const list = [];
    for (const key of catalog.keys()) {
      if (!/\{\w+\}/.test(key)) continue;
      const parts = key.split(/(\{\w+\})/);
      const names = [];
      let literal = 0;
      const src = parts
        .map((p) => {
          const m = /^\{(\w+)\}$/.exec(p);
          if (m) {
            names.push(m[1]);
            return "(.+?)";
          }
          literal += p.length;
          return p.replace(/[.*+?^$()|[\]\\{}]/g, "\\$&");
        })
        .join("");
      if (literal < 3) continue; // padrão sem texto fixo casaria com qualquer coisa
      list.push({ key, names, literal, re: new RegExp(`^${src}$`, "s") });
    }
    // o mais específico (mais texto fixo) primeiro
    list.sort((a, b) => b.literal - a.literal);
    patterns = list;
    patternVersion = catalogVersion;
  }

  function matchPattern(text) {
    if (text.length > 400) return null;
    if (dynCache.has(text)) return dynCache.get(text);
    if (!patterns || patternVersion !== catalogVersion) buildPatterns();
    let hit = null;
    for (const p of patterns) {
      const m = p.re.exec(text);
      if (m) {
        const values = {};
        p.names.forEach((n, i) => (values[n] = m[i + 1]));
        hit = { key: p.key, values };
        break;
      }
    }
    if (dynCache.size > 600) dynCache.clear();
    dynCache.set(text, hit);
    return hit;
  }

  /** Tradução de um texto montado ("erro ao salvar (X)") pelo padrão que casar; null se nenhum casar. */
  function lookupDynamic(text, lang) {
    if (lang === SOURCE) return null;
    const hit = matchPattern(text);
    if (!hit) return null;
    return lookup(hit.key, lang).replace(/\{(\w+)\}/g, (m, k) => (Object.hasOwn(hit.values, k) ? hit.values[k] : m));
  }

  /** Para textos montados em JavaScript: t("Salvar") ou t("{n} agentes", { n: 3 }). */
  function t(source, params) {
    let out = current === SOURCE ? String(source) : lookup(collapse(source), current);
    if (params) out = out.replace(/\{(\w+)\}/g, (m, k) => (Object.hasOwn(params, k) ? String(params[k]) : m));
    return out;
  }

  /** Idioma inicial a partir da lista do navegador/sistema. Cai em inglês. */
  function detect(tags) {
    for (const tag of Array.isArray(tags) ? tags : []) {
      if (typeof tag !== "string") continue;
      const base = tag.trim().toLowerCase().split(/[-_]/)[0];
      if (isSupported(base)) return base;
    }
    return FALLBACK;
  }

  // ---------------------------------------------------------------- DOM
  const SKIP_TEXT = "script,style,code,pre,textarea,input,.xterm,.canvas-terminal-screen,.node-title,[data-no-i18n],[contenteditable=true]";
  const SKIP_ATTR = "script,style,.xterm,[data-no-i18n]";
  const ATTRS = ["title", "placeholder", "aria-label"];
  const originalText = new WeakMap(); // nó de texto → português de origem
  const writtenText = new WeakMap(); // nó de texto → último valor que NÓS escrevemos
  const originalAttr = new WeakMap(); // elemento → { atributo: origem }
  const writtenAttr = new WeakMap(); // elemento → { atributo: último valor nosso }
  let observer = null;
  let rootEl = null;

  function translateTextNode(node) {
    const parent = node.parentElement;
    if (!parent || parent.closest(SKIP_TEXT)) return;
    const value = node.nodeValue || "";
    // se o app escreveu um texto novo depois de nós, o valor novo passa a ser a origem
    if (writtenText.get(node) !== value) originalText.set(node, value);
    const src = originalText.get(node) ?? value;
    const key = collapse(src);
    let out = src;
    if (current !== SOURCE && key) {
      // exato primeiro; se não houver, um padrão com variáveis ("erro ao salvar ({code})")
      const translated = catalog.has(key) ? lookup(key, current) : lookupDynamic(key, current);
      const core = translated === null ? null : /\S[\s\S]*\S|\S/.exec(src);
      if (core && translated !== null) out = src.slice(0, core.index) + translated + src.slice(core.index + core[0].length);
    }
    writtenText.set(node, out);
    if (out !== value) {
      touched = true;
      node.nodeValue = out;
    }
  }

  function translateAttrs(el) {
    if (el.closest(SKIP_ATTR)) return;
    for (const attr of ATTRS) {
      const value = el.getAttribute(attr);
      if (value === null) continue;
      let orig = originalAttr.get(el);
      if (!orig) originalAttr.set(el, (orig = {}));
      let written = writtenAttr.get(el);
      if (!written) writtenAttr.set(el, (written = {}));
      if (written[attr] !== value) orig[attr] = value; // o app mudou o atributo: nova origem
      const src = orig[attr] ?? value;
      const key = collapse(src);
      let out = src;
      if (current !== SOURCE) {
        const translated = catalog.has(key) ? lookup(key, current) : lookupDynamic(key, current);
        if (translated !== null) out = translated;
      }
      written[attr] = out;
      if (out !== value) {
        touched = true;
        el.setAttribute(attr, out);
      }
    }
  }

  function apply(node) {
    const start = node || rootEl || (typeof document !== "undefined" ? document.body : null);
    if (!start) return;
    if (start.nodeType === 3) return translateTextNode(start);
    if (start.nodeType !== 1) return;
    translateAttrs(start);
    const walker = start.ownerDocument.createTreeWalker(start, 1 | 4); // elementos e textos
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.nodeType === 3) translateTextNode(n);
      else translateAttrs(n);
    }
  }

  function observe(el) {
    rootEl = el || (typeof document !== "undefined" ? document.body : null);
    if (!rootEl || typeof MutationObserver === "undefined") return;
    if (observer) observer.disconnect();
    observer = new MutationObserver((records) => {
      if (current === SOURCE && !touched) return; // padrão: nada a fazer
      for (const r of records) {
        if (r.type === "characterData") translateTextNode(r.target);
        else if (r.type === "attributes") translateAttrs(r.target);
        else for (const added of r.addedNodes) apply(added);
      }
    });
    observer.observe(rootEl, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  }

  function setLang(lang, opts) {
    if (!isSupported(lang)) return false;
    current = lang;
    if (typeof document !== "undefined") document.documentElement.setAttribute("lang", LOCALE_TAG[lang] || lang);
    if (!opts || opts.persist !== false) {
      try {
        localStorage.setItem(STORAGE_KEY, lang);
      } catch {
        // sem armazenamento: vale só nesta sessão
      }
    }
    if (current !== SOURCE || touched) apply();
    for (const fn of listeners) {
      try {
        fn(lang);
      } catch {
        // um ouvinte com defeito não impede a troca
      }
    }
    return true;
  }

  function stored() {
    try {
      const v = localStorage.getItem(STORAGE_KEY);
      return v && isSupported(v) ? v : null;
    } catch {
      return null;
    }
  }

  /** Inicia: preferência salva → idioma do sistema → inglês. Liga o observador e traduz a página. */
  function init(opts) {
    const nav = typeof navigator !== "undefined" ? [...(navigator.languages || []), navigator.language] : [];
    const lang = stored() || detect(opts && opts.languages ? opts.languages : nav);
    observe(opts && opts.root);
    setLang(lang, { persist: false });
    return lang;
  }

  return {
    LANGS,
    LOCALE_TAG,
    NATIVE_NAME,
    STORAGE_KEY,
    register,
    t,
    detect,
    init,
    apply,
    setLang,
    getLang: () => current,
    onChange: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
    has: (source) => catalog.has(collapse(source)) || matchPattern(collapse(source)) !== null,
    lookup,
    lookupDynamic,
    sources: () => [...catalog.keys()],
  };
});
