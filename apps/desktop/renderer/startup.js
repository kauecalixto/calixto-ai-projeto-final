// Animação de abertura do Calixto AI: a mesma marca da despedida, com os agentes saindo dela para fora. Aparece no primeiro
// quadro e some quando o app JÁ está pronto (nunca antes: ela só cobre o carregamento). O tempo mínimo existe para a cena
// não piscar quando o app abre rápido; se o app demorar mais que isso, a abertura espera o app, e não o contrário.
import { playFarewell } from "./farewell.js";

export const MIN_STARTUP_MS = 1900;
export const MIN_STARTUP_REDUCED_MS = 250;
const LEAVE_MS = 420; // igual à transição de opacidade no CSS

/**
 * @param {object} o
 * @param {Document} [o.doc]
 * @param {string} [o.title]
 * @param {string} [o.sub]
 * @param {boolean} [o.reduced]
 * @param {() => number} [o.now]
 * @returns {{ finish: () => Promise<void> }}
 */
export function playStartup({ doc = document, title = "Calixto AI", sub = "", reduced = false, now = () => performance.now() } = {}) {
  const t0 = now();
  const root = playFarewell({ doc, title, sub, reduced, id: "startup" });
  let done = null;
  return {
    /** Chamada quando o app está pronto: espera o mínimo da cena, esmaece e remove. Pode ser chamada mais de uma vez. */
    finish() {
      if (done) return done;
      const wait = Math.max(0, (reduced ? MIN_STARTUP_REDUCED_MS : MIN_STARTUP_MS) - (now() - t0));
      done = new Promise((resolve) => {
        setTimeout(() => {
          root.classList.add("leaving");
          setTimeout(() => {
            root.remove();
            doc.body.classList.remove("farewell-on");
            resolve();
          }, LEAVE_MS);
        }, wait);
      });
      return done;
    },
  };
}
