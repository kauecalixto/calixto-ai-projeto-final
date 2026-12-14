// Cena do Calixto AI, compartilhada pela ABERTURA e pela DESPEDIDA. O desenho conta o que o produto é: agentes (pontos de luz)
// ligados por um fio que forma o "C" da marca, com a estrela dourada no centro.
//   abertura (id "startup"):  os agentes chegam de todos os lados, o fio os liga desenhando o "C", eles se fundem nele, os dois nós
//                             das pontas acendem e a estrela se acende por último, com um clarão.
//   despedida (id "farewell"): o inverso. O fio se desfaz, os agentes se dispersam e a estrela fica por último: pulsa e vai apagando.
// O processo principal controla o tempo (a cena nunca atrasa o encerramento; ela só ocupa a tela). Só transform/opacity.
// Com "reduzir movimento": a marca montada, parada, e só o texto aparece (sem agentes, anéis nem clarão).

const NS = "http://www.w3.org/2000/svg";
const BEADS = 12;
const ARC_R = 32; // raio do "C" no desenho de 200 x 200
const START_DEG = -38; // ponta de cima do "C" (graus, y para baixo); o fio vai em sentido anti-horário até +38

const beadAt = (i) => {
  const deg = START_DEG - (284 * i) / (BEADS - 1);
  const a = (deg * Math.PI) / 180;
  return { x: 100 + ARC_R * Math.cos(a), y: 100 + ARC_R * Math.sin(a) };
};

/**
 * @param {object} o
 * @param {Document} [o.doc]
 * @param {string} [o.title] texto principal (já traduzido pelo app)
 * @param {string} [o.sub] linha de apoio (já traduzida pelo app)
 * @param {boolean} [o.reduced] movimento reduzido
 * @param {string} [o.id] "farewell" ao fechar, "startup" ao abrir
 * @returns {HTMLElement} o overlay (já no DOM)
 */
export function playFarewell({ doc = document, title: titleText = "", sub: subText = "", reduced = false, id = "farewell" } = {}) {
  const existing = doc.getElementById(id);
  if (existing) return existing;
  const root = doc.createElement("div");
  root.id = id;
  root.setAttribute("role", "status");
  root.setAttribute("aria-live", "polite");
  if (reduced) root.dataset.reduced = "true";

  const stage = doc.createElement("div");
  stage.className = "farewell-stage";

  const scene = doc.createElementNS(NS, "svg");
  scene.setAttribute("class", "farewell-scene");
  scene.setAttribute("viewBox", "0 0 200 200");
  scene.setAttribute("aria-hidden", "true");
  scene.innerHTML =
    "<defs>" +
    '<linearGradient id="fw-bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5b86ff"/><stop offset="0.55" stop-color="#5a5ff0"/><stop offset="1" stop-color="#7a3fe0"/></linearGradient>' +
    '<radialGradient id="fw-shine" cx="0.28" cy="0.18" r="0.7"><stop offset="0" stop-color="#ffffff" stop-opacity="0.32"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></radialGradient>' +
    '<linearGradient id="fw-glass" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#b9dcff"/></linearGradient>' +
    '<linearGradient id="fw-gold" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff3b0"/><stop offset="1" stop-color="#f5b73b"/></linearGradient>' +
    '<linearGradient id="fw-ray" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fde68a" stop-opacity="0"/><stop offset="0.5" stop-color="#fff7cf" stop-opacity="0.95"/><stop offset="1" stop-color="#fde68a" stop-opacity="0"/></linearGradient>' +
    "</defs>" +
    '<g class="farewell-plate"><rect x="44" y="44" width="112" height="112" rx="30" fill="url(#fw-bg)"/><rect x="44" y="44" width="112" height="112" rx="30" fill="url(#fw-shine)"/><rect x="44.6" y="44.6" width="110.8" height="110.8" rx="29.4" fill="none" stroke="#fff" stroke-opacity="0.28"/></g>' +
    '<path class="farewell-c" d="M125.2 80.3A32 32 0 1 0 125.2 119.7" fill="none" stroke="url(#fw-glass)" stroke-width="12.8" stroke-linecap="round"/>' +
    '<g class="farewell-node"><circle cx="128.8" cy="76.8" r="9.2" fill="#eaf4ff"/><circle cx="128.8" cy="76.8" r="3.8" fill="#5a6ff0"/></g>' +
    '<g class="farewell-node"><circle cx="128.8" cy="123.2" r="9.2" fill="#eaf4ff"/><circle cx="128.8" cy="123.2" r="3.8" fill="#6a55ec"/></g>' +
    '<g class="farewell-flare"><rect x="76" y="99.2" width="64" height="1.6" fill="url(#fw-ray)"/><rect x="107.2" y="68" width="1.6" height="64" fill="url(#fw-ray)"/></g>' +
    '<path class="farewell-star" d="M108 83C109.4 93.2 114.8 98.6 125 100 114.8 101.4 109.4 106.8 108 117 106.6 106.8 101.2 101.4 91 100 101.2 98.6 106.6 93.2 108 83Z" fill="url(#fw-gold)"/>';

  // os agentes: pontos de luz sobre o arco do "C" (a posição final); cada um parte de um lugar diferente (e volta a se dispersar na despedida)
  if (!reduced) {
    for (let i = 0; i < BEADS; i++) {
      const p = beadAt(i);
      const a = (i * 137.5 * Math.PI) / 180; // espalhamento determinístico (sem sorteio: a cena é sempre a mesma)
      const r = 120 + (i % 4) * 26;
      const bead = doc.createElementNS(NS, "circle");
      bead.setAttribute("class", "farewell-orb");
      bead.setAttribute("cx", p.x.toFixed(1));
      bead.setAttribute("cy", p.y.toFixed(1));
      bead.setAttribute("r", "4.4");
      bead.style.setProperty("--sx", (Math.cos(a) * r).toFixed(0) + "px");
      bead.style.setProperty("--sy", (Math.sin(a) * r * 0.8).toFixed(0) + "px");
      bead.style.setProperty("--bd", i * 38 + "ms");
      scene.append(bead);
    }
  }
  stage.append(scene);

  if (!reduced) {
    for (let i = 0; i < 2; i++) {
      const ring = doc.createElement("span");
      ring.className = "farewell-ring";
      ring.style.setProperty("--rd", (id === "startup" ? 1000 + i * 260 : 900 + i * 260) + "ms");
      stage.append(ring);
    }
  }

  const title = doc.createElement("div");
  title.className = "farewell-title";
  title.textContent = titleText;
  const sub = doc.createElement("div");
  sub.className = "farewell-sub";
  sub.textContent = subText;
  stage.append(title, sub);

  root.append(stage);
  doc.body.append(root);
  doc.body.classList.add("farewell-on");
  // força o primeiro quadro antes de ligar a animação (a transição parte do estado inicial)
  void root.offsetWidth;
  root.classList.add("play");
  return root;
}
