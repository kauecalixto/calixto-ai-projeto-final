// Tira o que é da INTERFACE do agente (eco da pergunta, linha do prompt, barra de status, "Churned for 1s", rodapés do Codex)
// e deixa a resposta. Heurística para TUIs como Claude Code, Codex e Antigravity; se sobrar nada, devolve o texto original.
//
// Há uma versão equivalente no daemon (packages/agents/src/reply-clean.ts) que roda ANTES da tradução. A diferença é só a
// "calha": o daemon tira os 2 espaços de alinhamento das linhas de continuação (para o religamento de quebras funcionar), o
// chat mantém o recuo (listas e blocos continuam como o agente escreveu). Um teste compara as duas nas mesmas capturas.

const NOISE = [
  /^\s*[❯>›]\s*$/, // linha do prompt vazia
  /^[─━═╌┄-]{6,}\s*$/, // régua
  /^[╭╰│┌└├].*[╮╯│┐┘┤]\s*$/, // moldura de caixa
  /^[✻✢✳✶✽]\s.*(\bfor \d+\s?[smh]\b|esc to interrupt|Churned|Brewed|Baked|Cogitated|Crunched)/i, // spinner do Claude Code
  /^\s*Worked for \d+/i, // "Worked for 1s • 18:13" (Codex)
  /shift\+tab|bypass permissions|auto mode on|\? for shortcuts|esc to interrupt|ctrl\+c to|Ask Codex to do anything/i,
  /^\s*GPT-[\w.-]+\s.*·/i, // rodapé de modelo do Codex
];

const squash = (s) => String(s).replace(/\s+/g, "");

/**
 * @param {string} raw
 * @param {string} prompt o que foi enviado ao agente (é o que a TUI repete no eco)
 * @param {{ dedent?: boolean }} [opts] dedent: tira a "calha" de 2 espaços das linhas seguintes ao marcador
 */
export function cleanAgentReply(raw, prompt, opts = {}) {
  const text = String(raw ?? "");
  const wanted = String(prompt ?? "").replace(/\s+/g, " ").trim();
  const head = wanted.slice(0, 24);
  const full = squash(wanted);
  const lines = text.split(/\r?\n/);
  const kept = [];
  let gutter = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const t = line.trim();
    // eco da pergunta: a linha do prompt do agente que repete o início do que foi enviado a ele...
    if (head && /^[❯>›]/.test(t) && t.replace(/\s+/g, " ").includes(head)) {
      // ...e as linhas seguintes quando a TUI quebrou o eco pela largura da tela ("... para que" / "ele serve.")
      let echoed = squash(t.replace(/^[❯>›]\s*/, "")).replace(/…$/, "");
      let j = i + 1;
      while (j < lines.length) {
        const next = lines[j].trim();
        if (!next || echoed.length >= full.length) break;
        const joined = echoed + squash(next).replace(/…$/, "");
        if (!full.startsWith(joined)) break;
        echoed = joined;
        j++;
      }
      i = j - 1;
      continue;
    }
    if (NOISE.some((re) => re.test(t))) continue;
    if (/^\s*[●⏺•]\s?/.test(line)) {
      gutter = true;
      kept.push(line.replace(/^(\s*)[●⏺•]\s?/, "$1"));
    } else {
      kept.push(opts.dedent && gutter && /^ {2}/.test(line) && /\S/.test(line) ? line.slice(2) : line);
    }
  }
  const out = kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return out || text.trim();
}
