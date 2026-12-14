// showOriginal: botão pequeno que alterna o texto de uma bolha do chat entre duas versões (o que foi escrito / o que foi traduzido).
// Fica em módulo próprio para poder ser testado no app real sem depender de um agente de verdade.

/**
 * @param {HTMLElement} bubbleEl bolha existente (o conteúdo dela é substituído)
 * @param {{labelA: string, labelB: string, textA: string, textB: string}} opts
 * @param {(source: string) => string} [tr] tradutor dos rótulos (padrão: devolve o português)
 */
export function addOriginalToggle(bubbleEl, { labelA, labelB, textA, textB }, tr = (s) => s) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "chat-orig-btn";
  btn.textContent = tr(labelA);
  let showingB = false;
  const body = document.createElement("span");
  body.className = "chat-bubble-text";
  body.textContent = textA;
  bubbleEl.replaceChildren(body, btn);
  btn.addEventListener("click", () => {
    showingB = !showingB;
    body.textContent = showingB ? textB : textA;
    btn.textContent = tr(showingB ? labelB : labelA);
    bubbleEl.classList.toggle("chat-showing-original", showingB);
  });
}
