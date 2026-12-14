// Assistente de instalação do Calixto AI (tela). Fala só com o processo principal pelo objeto `window.setup` (preload): escolher pasta,
// verificar espaço/permissão, instalar (com progresso real) e abrir o app. Nada de rede, nada de script inline (CSP rígida).
// Os textos NÃO ficam aqui: vêm de ./locales/<idioma>.js (um arquivo por idioma, carregados do disco, sem rede). O inglês é a base:
// uma chave que faltar num idioma aparece em inglês, nunca vazia.
const $ = (id) => document.getElementById(id);
const api = window.setup;
const ORDER = ["welcome", "terms", "location", "options", "install", "done"];

let S = {};
let info = null;
const state = { page: "welcome", checkOk: false, installing: false, forceNext: false, result: null, tipTimer: 0, checkTimer: 0, checkSeq: 0 };

const fmt = (s, p = {}) => String(s).replace(/\{(\w+)\}/g, (m, k) => (k in p ? String(p[k]) : m));
const bytes = (n) => {
  const nf = (v, d) => new Intl.NumberFormat(S.htmlLang || "en", { minimumFractionDigits: d, maximumFractionDigits: d }).format(v); // separador decimal do idioma
  return n >= 1073741824 ? `${nf(n / 1073741824, 1)} GB` : `${nf(Math.round(n / 1048576), 0)} MB`;
};

/** Carrega o inglês (base) e o idioma escolhido; o código vem do processo principal (já validado), e aqui só é aceito se tiver o formato esperado. */
async function loadStrings(code) {
  const base = (await import("./locales/en.js")).default;
  if (code === "en" || !/^[a-z]{2,3}(-[A-Za-z0-9]+)?$/.test(code)) return base;
  try {
    return { ...base, ...(await import(`./locales/${code}.js`)).default };
  } catch {
    return base;
  }
}

function applyStrings() {
  document.documentElement.lang = S.htmlLang || "en";
  for (const el of document.querySelectorAll("[data-t]")) {
    const v = S[el.dataset.t];
    if (typeof v === "string") el.textContent = v;
  }
  for (const el of document.querySelectorAll("[data-t-aria]")) {
    const v = S[el.dataset.tAria];
    if (typeof v === "string") el.setAttribute("aria-label", v);
  }
  document.title = S.windowTitle;
}

function show(page) {
  state.page = page;
  for (const p of document.querySelectorAll(".page")) {
    const on = p.dataset.page === page;
    p.hidden = !on;
    if (on) {
      p.classList.remove("enter");
      void p.offsetWidth;
      p.classList.add("enter");
    }
  }
  const at = ORDER.indexOf(page);
  document.querySelectorAll("#steps li").forEach((li, i) => {
    li.classList.toggle("current", i === at);
    li.classList.toggle("done", i < at);
    if (i === at) li.setAttribute("aria-current", "step");
    else li.removeAttribute("aria-current");
  });
  document.body.dataset.page = page;
  buttons();
}

function buttons() {
  const back = $("back");
  const next = $("next");
  back.hidden = false;
  next.hidden = false;
  back.disabled = false;
  next.disabled = false;
  const update = Boolean(info?.existing);
  switch (state.page) {
    case "welcome":
      back.textContent = S.cancel;
      next.textContent = update ? S.update : S.start;
      break;
    case "terms":
      back.textContent = S.back;
      next.textContent = S.next;
      next.disabled = !$("accept").checked;
      break;
    case "location":
      back.textContent = S.back;
      next.textContent = S.next;
      next.disabled = !state.checkOk;
      break;
    case "options":
      back.textContent = S.back;
      next.textContent = S.install;
      break;
    case "install":
      back.hidden = true;
      next.hidden = true;
      break;
    case "done":
      back.hidden = true;
      next.textContent = S.finish;
      break;
  }
}

// ------------------------------------------------------------------ local de instalação
async function checkDir() {
  const dir = $("dir").value;
  const seq = ++state.checkSeq;
  state.checkOk = false;
  buttons();
  const st = $("dir-status");
  st.className = "status";
  st.textContent = S.locChecking;
  const r = await api.check(dir);
  if (seq !== state.checkSeq || !r) return; // uma verificação mais nova já está valendo
  state.checkOk = Boolean(r.ok);
  const ratio = r.freeBytes > 0 ? Math.min(1, (r.requiredBytes * 1.3) / r.freeBytes) : 1;
  $("meter-fill").style.width = `${Math.max(2, Math.round(ratio * 100))}%`;
  $("meter-fill").classList.toggle("tight", ratio > 0.85);
  $("meter-legend").textContent = fmt(S.locSpace, { need: bytes(Math.ceil(r.requiredBytes * 1.3)), free: r.freeBytes > 1e15 ? "—" : bytes(r.freeBytes) });
  if (r.ok) {
    st.className = "status ok";
    st.textContent = r.existingVersion ? fmt(S.locUpdate, { v: r.existingVersion }) : S.locOk;
  } else {
    st.className = "status bad";
    st.textContent = S[`e_${r.code}`] ?? S.e_BAD_TARGET;
  }
  buttons();
}
function scheduleCheck() {
  clearTimeout(state.checkTimer);
  state.checkOk = false;
  buttons();
  state.checkTimer = setTimeout(checkDir, 250);
}

// ------------------------------------------------------------------ instalação
function setProgress(pct, stage) {
  const v = Math.max(0, Math.min(100, pct));
  $("wire-fill").style.width = `${v}%`;
  $("wire-star").style.left = `${v}%`;
  $("pct").textContent = `${Math.round(v)}%`;
  $("pct").setAttribute("aria-valuenow", String(Math.round(v)));
  if (stage && S[`stage_${stage}`]) $("inst-stage").textContent = S[`stage_${stage}`];
}

function startTips() {
  let i = 0;
  const tip = $("inst-tip");
  tip.textContent = S.tips[0];
  clearInterval(state.tipTimer);
  state.tipTimer = setInterval(() => {
    i = (i + 1) % S.tips.length;
    tip.classList.remove("swap");
    void tip.offsetWidth;
    tip.textContent = S.tips[i];
    tip.classList.add("swap");
  }, 4200);
}

async function runInstall(forceClose = false) {
  state.installing = true;
  $("errorbox").hidden = true;
  $("pct").hidden = false;
  document.querySelector(".wire").hidden = false;
  $("inst-title").textContent = info?.existing ? S.instTitleUpdate : S.instTitle;
  show("install");
  setProgress(0, "check");
  startTips();
  const r = await api.install({ dir: $("dir").value, desktop: $("o-desktop").checked, startMenu: $("o-start").checked, forceClose });
  state.installing = false;
  clearInterval(state.tipTimer);
  if (r && r.ok) {
    state.result = r;
    setProgress(100, "done");
    await new Promise((res) => setTimeout(res, 450)); // deixa o fio fechar antes de trocar de tela
    $("done-text").textContent = r.updated ? fmt(S.doneUpdated, { v: r.version }) : fmt(S.doneInstalled, { v: r.version, dir: r.dir });
    $("d-launch").checked = $("o-launch").checked;
    show("done");
    return;
  }
  showError(r?.code ?? "EXTRACT_FAILED");
}

function showError(code) {
  const [title, body] = S[`err_${code}`] ?? S.err_EXTRACT_FAILED;
  $("err-title").textContent = title;
  $("err-body").textContent = body;
  $("inst-stage").textContent = "";
  $("inst-tip").textContent = "";
  document.querySelector(".wire").hidden = true;
  $("pct").hidden = true;
  const actions = $("err-actions");
  actions.replaceChildren();
  const add = (label, fn, kind = "ghost") => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `btn ${kind}`;
    b.textContent = label;
    b.addEventListener("click", fn);
    actions.append(b);
    return b;
  };
  if (code === "APP_RUNNING") {
    add(state.forceNext ? S.closeForce : S.closeApp, () => {
      const force = state.forceNext;
      state.forceNext = true; // se continuar aberto, a próxima oferta é forçar
      runInstall(force);
    }, "primary");
  } else if (code === "NO_SPACE" || code === "NO_PERMISSION" || code === "BAD_TARGET" || code === "NOT_EMPTY") {
    add(S.otherFolder, () => { show("location"); scheduleCheck(); }, "primary");
    if (code === "NO_SPACE") add(S.retry, () => runInstall());
  } else if (code === "INTEGRITY") {
    add(S.exit, () => api.windowAction("close"), "primary");
  } else {
    add(S.retry, () => runInstall(), "primary");
  }
  $("errorbox").hidden = false;
  $("errorbox").querySelector("button")?.focus();
  document.body.dataset.error = code;
}

// ------------------------------------------------------------------ navegação
async function next() {
  switch (state.page) {
    case "welcome": show("terms"); break;
    case "terms": show("location"); await checkDir(); break;
    case "location": if (state.checkOk) show("options"); break;
    case "options": await runInstall(); break;
    case "done":
      if ($("d-launch").checked && state.result) await api.launch(state.result.dir);
      api.windowAction("close");
      break;
  }
}
function back() {
  switch (state.page) {
    case "welcome": api.windowAction("close"); break;
    case "terms": show("welcome"); break;
    case "location": show("terms"); break;
    case "options": show("location"); break;
  }
}

// Ilustração das boas-vindas: o "C" da marca em grande, a estrela dourada e os agentes (pontos de luz) em órbita ligados por um fio.
function buildHero() {
  const NS = "http://www.w3.org/2000/svg";
  const svg = $("hero");
  const mk = (tag, attrs, cls) => {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    if (cls) el.setAttribute("class", cls);
    return el;
  };
  const defs = mk("defs", {});
  defs.innerHTML =
    '<radialGradient id="hero-glow" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#6366f1" stop-opacity="0.38"/><stop offset="1" stop-color="#6366f1" stop-opacity="0"/></radialGradient>' +
    '<linearGradient id="hero-wire" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#38bdf8"/><stop offset="1" stop-color="#a855f7"/></linearGradient>';
  svg.append(defs, mk("circle", { cx: 150, cy: 150, r: 150 }, "hero-glow"));
  const orbit = mk("g", {}, "hero-orbit");
  orbit.append(mk("circle", { cx: 150, cy: 150, r: 112 }, "hero-ring"), mk("circle", { cx: 150, cy: 150, r: 132 }, "hero-ring"));
  const N = 14;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2;
    const r = i % 2 ? 112 : 132;
    const bead = mk("circle", { cx: (150 + Math.cos(a) * r).toFixed(1), cy: (150 + Math.sin(a) * r).toFixed(1), r: i % 3 === 0 ? 4 : 2.8 }, "hero-bead");
    bead.style.animationDelay = `${(i * 0.23).toFixed(2)}s`;
    orbit.append(bead);
  }
  svg.append(orbit);
  svg.append(
    mk("path", { d: "M198.9 111.8A62 62 0 1 0 198.9 188.2", fill: "none", stroke: "url(#m-glass)", "stroke-width": 20, "stroke-linecap": "round", opacity: 0.92 }),
    mk("circle", { cx: 204, cy: 106, r: 14, fill: "#eaf4ff" }), mk("circle", { cx: 204, cy: 106, r: 6, fill: "#5a6ff0" }),
    mk("circle", { cx: 204, cy: 194, r: 14, fill: "#eaf4ff" }), mk("circle", { cx: 204, cy: 194, r: 6, fill: "#6a55ec" }),
    mk("path", { d: "M160 124C162.2 140.3 170.7 148.2 186 150 170.7 151.8 162.2 159.7 160 176 157.8 159.7 149.3 151.8 134 150 149.3 148.2 157.8 140.3 160 124Z", fill: "url(#m-gold)" }, "hero-star"),
  );
}

async function init() {
  info = await api.info();
  if (!info) return;
  S = await loadStrings(info.lang);
  applyStrings();
  $("rail-ver").textContent = `v${info.version}`;
  $("terms-text").textContent = S.terms;
  $("c-install").textContent = fmt(S.cInstall, { v: info.version, size: bytes(info.totalBytes) });
  $("c-req").textContent = fmt(S.cReq, { need: bytes(Math.ceil(info.totalBytes * 1.3)) });
  $("dir").value = info.defaultDir;
  if (info.existing) {
    $("existing-text").textContent = info.existing.version && info.existing.version !== "?" ? fmt(S.existing, { v: info.existing.version }) : S.existingUnknown;
    $("existing-callout").hidden = false;
  }
  buildHero();
  $("accept").addEventListener("change", buttons);
  $("dir").addEventListener("input", scheduleCheck);
  $("browse").addEventListener("click", async () => {
    const p = await api.pick($("dir").value);
    if (p) {
      // escolher uma pasta qualquer: instala numa subpasta "Calixto AI" para não misturar com o que já existe nela
      const base = p.replace(/[\\/]+$/, "");
      $("dir").value = /calixto/i.test(base.split(/[\\/]/).pop() ?? "") ? base : `${base}\\Calixto AI`;
      scheduleCheck();
    }
  });
  $("back").addEventListener("click", back);
  $("next").addEventListener("click", next);
  $("err-log").addEventListener("click", () => api.openLog());
  $("tb-min").addEventListener("click", () => api.windowAction("minimize"));
  $("tb-close").addEventListener("click", () => api.windowAction("close"));
  api.onProgress((p) => setProgress(p.pct, p.stage));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !(e.target instanceof HTMLButtonElement) && !$("next").disabled && !$("next").hidden) next();
  });
  show("welcome");
  document.body.dataset.ready = "true";
}

void init();
