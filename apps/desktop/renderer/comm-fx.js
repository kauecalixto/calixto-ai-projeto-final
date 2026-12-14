// Animação da comunicação entre agentes. Recebe o evento REAL `agent.comm` do orquestrador (daemon) e mostra, nos fios que já
// existem no canvas, quem está falando com quem e em que estado: nada é simulado, sem evento não há animação.
//
// Fases do evento (daemon): sending -> processing -> done | pending | failed. O que a tela mostra:
//   sending     comunicando: partículas correm do remetente ao destino; o remetente fica em destaque
//   processing  processando: o destino "respira" e o fio corre devagar
//   done        concluído:   a resposta volta em partículas verdes (destino -> remetente) e o fio fica verde
//   pending     aguardando:  âmbar, parado (o agente não respondeu no prazo)
//   failed      falha:       vermelho, some em poucos segundos
// Cada fase tem uma duração mínima visível (o daemon pode trocar de fase em milissegundos). Várias conversas ao mesmo tempo
// são independentes (um commId cada). Com "reduzir movimento" no sistema não há partículas nem pulsos: só cor e etiqueta.

export const MIN_SENDING_MS = 900;
export const MIN_RETURN_MS = 900;
const DONE_HOLD_MS = 1400; // verde parado depois do retorno
const FAILED_HOLD_MS = 2800;
const PENDING_HOLD_MS = 15_000;
const MAX_ACTIVE = 12;
const PARTICLES = 3;
const NS = "http://www.w3.org/2000/svg";

const PHASE_CLASS = { sending: "comm-sending", processing: "comm-processing", done: "comm-done", pending: "comm-pending", failed: "comm-failed" };
// quando vários estados incidem no mesmo cartão, mostra o mais importante
const PRIORITY = { failed: 5, pending: 4, processing: 3, sending: 2, done: 1 };

/**
 * @param {object} o
 * @param {Document} [o.doc]
 * @param {SVGElement} o.svg camada onde as partículas são desenhadas (mesmo sistema de coordenadas dos fios)
 * @param {(from: string, to: string) => ({id: string, from: string, to: string} | null)} o.findConnection
 * @param {(phase: string) => string} [o.label] rótulo (traduzido) de cada estado
 * @param {() => boolean} [o.reducedMotion]
 * @param {() => number} [o.now]
 * @param {(fn: FrameRequestCallback) => number} [o.raf]
 */
export function createCommFx({ doc = document, svg, findConnection, label = (p) => p, reducedMotion = () => false, now = () => performance.now(), raf = (fn) => requestAnimationFrame(fn) }) {
  /** @type {Map<string, any>} */
  const comms = new Map();
  let frame = 0;
  let sweep = 0;
  let g = null; // grupo das partículas

  const layer = () => {
    if (!g || !g.isConnected) {
      g = doc.createElementNS(NS, "g");
      g.setAttribute("class", "comm-particles");
      svg.append(g);
    }
    return g;
  };
  const esc = (s) => (globalThis.CSS?.escape ? CSS.escape(s) : String(s).replace(/["\\]/g, "\\$&"));
  const wireEl = (id) => doc.querySelector(`.connection-line[data-conn-id="${esc(id)}"]`);
  const cardEl = (id) => doc.querySelector(`.canvas-card[data-node-id="${esc(id)}"]`);

  /** Estado que cada cartão e cada fio devem mostrar agora (a partir de todas as conversas ativas). */
  function paint() {
    const nodeState = new Map();
    const wireState = new Map();
    for (const c of comms.values()) {
      const ph = c.shown;
      const put = (map, key, value) => {
        const cur = map.get(key);
        if (!cur || PRIORITY[value] > PRIORITY[cur]) map.set(key, value);
      };
      // o remetente só fica em destaque enquanto envia; o destino, até a conversa acabar
      if (c.fromNodeId && ph === "sending") put(nodeState, c.fromNodeId, "sending");
      put(nodeState, c.toNodeId, ph);
      if (c.conn) put(wireState, c.conn.id, ph);
    }
    for (const el of doc.querySelectorAll(".canvas-card[data-comm]")) {
      if (!nodeState.has(el.dataset.nodeId)) clearCard(el);
    }
    for (const [id, st] of nodeState) {
      const el = cardEl(id);
      if (!el) continue;
      if (el.dataset.comm !== st) {
        el.dataset.comm = st;
        let badge = el.querySelector(":scope > .comm-badge");
        if (!badge) {
          badge = doc.createElement("span");
          badge.className = "comm-badge";
          badge.setAttribute("role", "status");
          el.append(badge);
        }
        badge.dataset.phase = st;
        badge.textContent = label(st);
      }
    }
    for (const el of doc.querySelectorAll(".connection-line")) {
      const want = wireState.get(el.dataset.connId);
      for (const cls of Object.values(PHASE_CLASS)) el.classList.toggle(cls, want !== undefined && PHASE_CLASS[want] === cls);
    }
  }
  function clearCard(el) {
    delete el.dataset.comm;
    el.querySelector(":scope > .comm-badge")?.remove();
  }

  function dropParticles(c) {
    for (const p of c.dots ?? []) p.remove();
    c.dots = [];
    c.spark?.remove();
    c.spark = null;
  }

  function endComm(id) {
    const c = comms.get(id);
    if (!c) return;
    dropParticles(c);
    comms.delete(id);
  }

  /** Avança as fases visíveis respeitando as durações mínimas e remove o que já acabou. */
  function advance(t) {
    for (const [id, c] of [...comms]) {
      // fase visível -> fase pedida pelo daemon; "sending" só sai depois do tempo mínimo (senão o envio passaria despercebido)
      if (c.want !== c.shown && c.want !== "sending") {
        const minSend = reducedMotion() ? 0 : MIN_SENDING_MS;
        if ((c.shown === "sending" && t - c.shownAt >= minSend) || c.shown === "processing") {
          c.shown = c.want;
          c.shownAt = t;
        }
      }
      const age = t - c.shownAt;
      if (c.shown === "done" && age >= (reducedMotion() ? DONE_HOLD_MS : MIN_RETURN_MS + DONE_HOLD_MS)) endComm(id);
      else if (c.shown === "failed" && age >= FAILED_HOLD_MS) endComm(id);
      else if (c.shown === "pending" && age >= PENDING_HOLD_MS) endComm(id);
    }
  }

  function drawParticles(t) {
    const motion = !reducedMotion();
    for (const c of comms.values()) {
      const moving = motion && c.conn && (c.shown === "sending" || (c.shown === "done" && t - c.shownAt < MIN_RETURN_MS));
      if (!moving) {
        dropParticles(c);
        continue;
      }
      const wire = wireEl(c.conn.id);
      if (!wire || typeof wire.getTotalLength !== "function") {
        dropParticles(c);
        continue;
      }
      const len = wire.getTotalLength();
      if (!(len > 0)) continue;
      const returning = c.shown === "done";
      // o fio é desenhado de conn.from para conn.to; a conversa vai de c.fromNodeId para c.toNodeId (e volta na resposta)
      const forward = (c.conn.from === c.fromNodeId) !== returning;
      const period = returning ? MIN_RETURN_MS : 1100;
      if (c.dots.length !== PARTICLES || c.dotsReturn !== returning) {
        dropParticles(c);
        for (let i = 0; i < PARTICLES; i++) {
          const dot = doc.createElementNS(NS, "circle");
          dot.setAttribute("class", returning ? "comm-particle comm-particle-return" : "comm-particle");
          dot.setAttribute("r", String(5 - i * 0.9));
          layer().append(dot);
          c.dots.push(dot);
        }
        c.dotsReturn = returning;
        // a mensagem é a estrela da marca (dourada; verde-menta na volta), puxando um rastro de luz
        c.spark = doc.createElementNS(NS, "path");
        c.spark.setAttribute("class", returning ? "comm-spark comm-spark-return" : "comm-spark");
        c.spark.setAttribute("d", "M0 -10C1 -3.8 3.8 -1 10 0 3.8 1 1 3.8 0 10 -1 3.8 -3.8 1 -10 0 -3.8 -1 -1 -3.8 0 -10Z");
        layer().append(c.spark);
      }
      const base = (t - c.shownAt) / period;
      c.dots.forEach((dot, i) => {
        let u = (base + i * 0.16) % 1;
        if (returning) u = Math.min(1, (t - c.shownAt) / period) - i * 0.07; // a resposta faz uma passada só
        if (u < 0) {
          dot.setAttribute("opacity", "0");
          return;
        }
        const k = forward ? u : 1 - u;
        const pt = wire.getPointAtLength(Math.min(len, Math.max(0, k * len)));
        dot.setAttribute("cx", pt.x.toFixed(1));
        dot.setAttribute("cy", pt.y.toFixed(1));
        const op = Math.sin(Math.PI * Math.min(1, Math.max(0, u))).toFixed(2);
        dot.setAttribute("opacity", op);
        if (i === 0 && c.spark) {
          c.spark.setAttribute("transform", `translate(${pt.x.toFixed(1)} ${pt.y.toFixed(1)}) rotate(${((t / 6) % 360).toFixed(0)})`);
          c.spark.setAttribute("opacity", op);
        }
      });
    }
  }

  function tick() {
    frame = 0;
    const t = now();
    advance(t);
    paint();
    drawParticles(t);
    schedule();
  }

  function schedule() {
    if (comms.size === 0) {
      if (sweep) clearTimeout(sweep), (sweep = 0);
      return;
    }
    const needsFrames = !reducedMotion() && [...comms.values()].some((c) => c.shown === "sending" || c.shown === "done");
    if (needsFrames) {
      if (!frame) frame = raf(tick);
    } else if (!sweep) {
      // sem partículas a mover não há quadro por quadro: só uma verificação por segundo (e a página oculta não gasta nada)
      sweep = setTimeout(() => {
        sweep = 0;
        tick();
      }, 250);
    }
  }

  return {
    /** Entrada: o evento `agent.comm` como veio do daemon. */
    handle(params) {
      if (!params || typeof params.commId !== "string" || typeof params.toNodeId !== "string") return;
      const t = now();
      let c = comms.get(params.commId);
      if (!c) {
        if (comms.size >= MAX_ACTIVE) endComm(comms.keys().next().value);
        const conn = params.fromNodeId ? findConnection(params.fromNodeId, params.toNodeId) : null;
        c = { id: params.commId, fromNodeId: params.fromNodeId ?? null, toNodeId: params.toNodeId, conn, shown: params.phase === "failed" ? "failed" : "sending", shownAt: t, want: params.phase, dots: [], dotsReturn: false };
        comms.set(params.commId, c);
      } else {
        c.want = params.phase;
        if (params.phase === "failed" && (c.shown === "sending" || c.shown === "processing")) {
          // a falha aparece na hora: não há o que esperar
          c.shown = "failed";
          c.shownAt = t;
        }
      }
      if (!c.conn && c.fromNodeId) c.conn = findConnection(c.fromNodeId, c.toNodeId);
      tick();
    },
    /** O canvas redesenhou os fios (os elementos são novos): repõe classes e partículas. */
    reapply() {
      if (comms.size) tick();
    },
    clear() {
      for (const id of [...comms.keys()]) endComm(id);
      paint();
    },
    activeCount: () => comms.size,
    /** Só para teste: o que está sendo mostrado. */
    snapshot: () => [...comms.values()].map((c) => ({ id: c.id, shown: c.shown, want: c.want, from: c.fromNodeId, to: c.toNodeId, wire: c.conn?.id ?? null, dots: c.dots.length })),
  };
}
