// Ícones para macOS e Linux.
// O app usa emoji e símbolos do Windows (📁 🌐 ⚡ ◎ ✦ ...) como ícones. Fora do Windows essas fontes não existem e aparecem
// quadradinhos. Neste script cada símbolo conhecido vira um ícone SVG de traço (como os da barra de ferramentas), sem mexer no
// texto original: o símbolo continua no `textContent` (escondido), então tudo que lê o texto da tela segue funcionando.
// No Windows nada acontece (o Windows tem as fontes). Terminais (.xterm), campos de texto e scripts nunca são tocados.
(() => {
  const NS = "http://www.w3.org/2000/svg";
  const u = (hex) => String.fromCodePoint(parseInt(hex, 16));

  const ASTERISK = '<path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9"/>';
  const SPARKLE = '<path d="M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z"/>';
  const TARGET = '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/>';
  const FILE = '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>';
  const CHECK_CIRCLE = '<circle cx="12" cy="12" r="9"/><path d="M8 12l3 3 5-6"/>';
  const BAN = '<circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/>';
  const X = '<path d="M6 6l12 12M18 6L6 18"/>';
  const MENU = '<path d="M4 7h16M4 12h16M4 17h16"/>';

  // código Unicode -> miolo do SVG (viewBox 24x24, traço)
  const ICONS = {
    "1F4C1": '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>', // 📁
    "1F310": '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>', // 🌐
    "1F4DD": FILE, "1F4C4": FILE, "1F4C3": FILE, // 📝 📄 📃
    "26A1": '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>', // ⚡
    "273A": ASTERISK, "273B": ASTERISK, "2722": ASTERISK, "2733": ASTERISK, "2736": ASTERISK, "273D": ASTERISK, // ✺ ✻ ✢ ✳ ✶ ✽
    "2699": '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9L7 7M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>', // ⚙
    "25CE": TARGET, "1F3AF": TARGET, // ◎ 🎯
    "2726": SPARKLE, "2728": SPARKLE, // ✦ ✨
    "25AF": '<rect x="8" y="4" width="8" height="16" rx="1.5"/>', // ▯
    "1F451": '<path d="M3 18h18M4 18L3 8l5 4 4-7 4 7 5-4-1 10"/>', // 👑
    "21BB": '<path d="M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5"/>', // ↻
    "1F4D6": '<path d="M2 5h7a3 3 0 0 1 3 3v12a2 2 0 0 0-2-2H2zM22 5h-7a3 3 0 0 0-3 3v12a2 2 0 0 1 2-2h8z"/>', // 📖
    "1F4CB": '<rect x="6" y="4" width="12" height="17" rx="2"/><path d="M9 4h6v3H9zM9 12h6M9 16h6"/>', // 📋
    "1F4AC": '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>', // 💬
    "1F916": '<rect x="5" y="8" width="14" height="11" rx="2"/><path d="M12 8V4M9 13h.01M15 13h.01"/>', // 🤖
    "2922": '<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>', // ⤢ expandir
    "2921": '<path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7"/>', // ⤡ recolher
    "1F4BE": '<path d="M5 3h11l3 3v15H5z"/><path d="M8 3v6h7V3M8 21v-7h8v7"/>', // 💾
    "1F6E1": '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>', // 🛡
    "1F9E0": '<path d="M9 4a3 3 0 0 0-3 3 3 3 0 0 0-2 3 3 3 0 0 0 1 5 3 3 0 0 0 4 4zM15 4a3 3 0 0 1 3 3 3 3 0 0 1 2 3 3 3 0 0 1-1 5 3 3 0 0 1-4 4z"/>', // 🧠
    "1F527": '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.8-.8-.8-2.8z"/>', // 🔧
    "1F9EA": '<path d="M9 3h6M10 3v6L4.5 19a1.5 1.5 0 0 0 1.3 2.2h12.4A1.5 1.5 0 0 0 19.5 19L14 9V3M7.5 14h9"/>', // 🧪
    "1F441": '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>', // 👁
    "1F680": '<path d="M5 15c-1 1-2 4-2 6 2 0 5-1 6-2M15 4c3-1 5-1 5-1s0 2-1 5l-6 6-4-4z"/><circle cx="15" cy="9" r="1.5"/>', // 🚀
    "1F41B": '<ellipse cx="12" cy="14" rx="5" ry="6"/><path d="M12 8V4M9 5l1.5 2M15 5l-1.5 2M3 13h4M17 13h4M4 19l3-2M20 19l-3-2M4 7l3 2M20 7l-3 2"/>', // 🐛
    "2328": '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>', // ⌨
    "1F4E5": '<path d="M12 3v12M7 10l5 5 5-5M4 21h16"/>', // 📥
    "1F4E4": '<path d="M12 21V9M7 14l5-5 5 5M4 3h16"/>', // 📤
    "270E": '<path d="M4 20l4-1 11-11-3-3L5 16z"/>', // ✎
    "2702": '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M8.5 8L20 19M8.5 16L20 5"/>', // ✂
    "2713": '<path d="M5 12l5 5 9-10"/>', // ✓
    "2715": X, "274C": X, // ✕ ❌
    "2705": CHECK_CIRCLE, "2611": CHECK_CIRCLE, // ✅ ☑
    "21B5": '<path d="M20 5v7a3 3 0 0 1-3 3H5M9 11l-4 4 4 4"/>', // ↵
    "29C9": '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>', // ⧉
    "1F4E6": '<path d="M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10"/>', // 📦
    "1F3A8": '<path d="M12 3a9 9 0 1 0 0 18c1.5 0 2-1 1.5-2.2-.5-1.2.3-2.3 1.6-2.3H17a4 4 0 0 0 4-4c0-5-4-9.5-9-9.5z"/>', // 🎨
    "26D4": BAN, "1F6D1": BAN, // ⛔ 🛑
    "26A0": '<path d="M12 3l10 18H2zM12 10v5M12 18h.01"/>', // ⚠
    "1F517": '<path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"/>', // 🔗
    "1F512": '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>', // 🔒
    "1F513": '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-2"/>', // 🔓
    "1F5D1": '<path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6"/>', // 🗑
    "263E": '<path d="M20 14A8 8 0 1 1 10 4a6.5 6.5 0 0 0 10 10z"/>', // ☾
    "2261": MENU, "2637": MENU, // ≡ ☷
    "276F": '<path d="M9 5l7 7-7 7"/>', "276E": '<path d="M15 5l-7 7 7 7"/>', // ❯ ❮
    "2195": '<path d="M12 4v16M8 8l4-4 4 4M8 16l4 4 4-4"/>', // ↕
  };
  // Estilo "duotone": a forma principal ganha um preenchimento suave (.f) e as faíscas/raio ficam sólidos (.s)
  const DUO = ["1F4C1", "1F310", "1F4DD", "1F4C4", "1F4C3", "1F4CB", "1F4AC", "1F916", "1F6E1", "1F4D6", "1F4BE", "1F9E0", "1F4E6", "1F512", "1F513", "2328", "1F3A8", "1F9EA", "1F451", "25CE", "1F3AF", "1F41B"];
  const SOLID = ["2726", "2728", "26A1"];
  const mark = (inner, cls) => inner.replace(/<(path|rect|circle|ellipse)/, `<$1 class="${cls}"`);
  for (const k of DUO) ICONS[k] = mark(ICONS[k], "f");
  for (const k of SOLID) ICONS[k] = mark(ICONS[k], "s");

  // Textos que dizem "Windows" e não fazem sentido em outro sistema
  const OS = /Mac/i.test(navigator.userAgent) ? "macOS" : "Linux";
  const PHRASES = [
    ["Local (Windows)", `Local (${OS})`],
    ["Avisos do Windows", "Avisos do sistema"],
    ["PATH do Windows", "PATH do sistema"],
    ["navegador padrão do Windows", "navegador padrão do sistema"],
  ];
  const fixPhrases = (text) => PHRASES.reduce((t, [from, to]) => t.split(from).join(to), text);

  // enfeites (nomes de tema etc.) sem equivalente útil: somem em vez de virar quadrado
  const DROP = ["1F9DB", "2615", "1F95B", "1F5FC", "1F332", "2744", "1F40B", "1F30C"].map(u);

  const glyphs = Object.keys(ICONS).map(u);
  const source = `(${[...glyphs, ...DROP].join("|")})\\uFE0F?`;
  const SKIP = ".xterm, textarea, input, script, style, .uico, [data-no-icons]";
  const byGlyph = new Map(Object.entries(ICONS).map(([hex, inner]) => [u(hex), inner]));

  function build(glyph) {
    const wrap = document.createElement("span");
    wrap.className = "uico";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.innerHTML = byGlyph.get(glyph);
    const text = document.createElement("span");
    text.className = "uico-glyph";
    text.textContent = glyph; // o texto original continua lá, só escondido
    wrap.append(svg, text);
    return wrap;
  }

  function replaceInText(node) {
    const text = node.nodeValue;
    if (!text) return;
    const fixed = fixPhrases(text);
    if (fixed !== text && !node.parentElement?.closest(".xterm, textarea, input, script, style")) node.nodeValue = fixed;
    const current = node.nodeValue;
    const re = new RegExp(source, "gu");
    if (!re.test(current)) return;
    const parent = node.parentElement;
    if (!parent || parent.closest(SKIP)) return;
    re.lastIndex = 0;
    const out = document.createDocumentFragment();
    let last = 0;
    for (const m of current.matchAll(re)) {
      if (m.index > last) out.append(current.slice(last, m.index));
      if (byGlyph.has(m[1])) out.append(build(m[1]));
      last = m.index + m[0].length;
    }
    if (last < current.length) out.append(current.slice(last));
    node.replaceWith(out);
  }

  const fixAttrs = (el) => {
    for (const a of ["title", "aria-label"]) {
      const v = el.getAttribute?.(a);
      if (v) {
        const f = fixPhrases(v);
        if (f !== v) el.setAttribute(a, f);
      }
    }
  };

  function scan(root) {
    if (root.nodeType === Node.TEXT_NODE) return replaceInText(root);
    if (root.nodeType !== Node.ELEMENT_NODE || root.closest(SKIP)) return;
    fixAttrs(root);
    root.querySelectorAll("[title], [aria-label]").forEach(fixAttrs);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const found = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) found.push(n);
    for (const n of found) replaceInText(n);
  }

  // Para os testes e para quem quiser forçar: `window.calixtoUnixIcons.apply(elemento)`.
  window.calixtoUnixIcons = { apply: scan, active: false };

  if (/Windows/i.test(navigator.userAgent)) return;
  window.calixtoUnixIcons.active = true;
  document.documentElement.classList.add("platform-unix");
  document.documentElement.dataset.os = OS === "macOS" ? "macos" : "linux";
  const start = () => {
    scan(document.body);
    new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === "characterData") scan(r.target);
        else if (r.type === "attributes") fixAttrs(r.target);
        else r.addedNodes.forEach((n) => scan(n));
      }
    }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["title", "aria-label"] });
  };
  if (document.body) start();
  else document.addEventListener("DOMContentLoaded", start);
})();
