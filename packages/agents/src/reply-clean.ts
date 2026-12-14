/**
 * Tira o que é da INTERFACE de um agente de tela cheia (eco da pergunta, linha do prompt, barra de status, "Churned for 1s",
 * moldura) e deixa a resposta. Heurística para Claude Code, Codex e Antigravity.
 *
 * Existe para o Language Engine: o que vai ao tradutor tem de ser só a resposta. Sem isso o tradutor recebia o eco da
 * pergunta e RESPONDIA a ele em vez de traduzir, e traduzia a linha de status ("✻ Brewed for 1s" virava "Fermentado por 1s").
 * Não muda o que `agent.ask` devolve quando nada é traduzido.
 */
const NOISE: readonly RegExp[] = [
  /^\s*[❯>›]\s*$/, // linha do prompt vazia
  /^[─━═╌┄-]{6,}\s*$/, // régua
  /^[╭╰│┌└├].*[╮╯│┐┘┤]\s*$/, // moldura de caixa
  /^[✻✢✳✶✽]\s.*(\bfor \d+\s?[smh]\b|esc to interrupt|Churned|Brewed|Baked|Cogitated|Crunched)/i, // spinner do Claude Code
  /^\s*Worked for \d+/i,
  /shift\+tab|bypass permissions|auto mode on|\? for shortcuts|esc to interrupt|ctrl\+c to|Ask Codex to do anything/i,
  /^\s*GPT-[\w.-]+\s.*·/i, // rodapé de modelo do Codex
];

const squash = (s: string): string => String(s).replace(/\s+/g, "");

export function cleanTuiReply(raw: string, sentPrompt: string): string {
  const text = String(raw ?? "");
  const wanted = String(sentPrompt ?? "").replace(/\s+/g, " ").trim();
  const head = wanted.slice(0, 24);
  const full = squash(wanted);
  const lines = text.split(/\r?\n/);
  const kept: string[] = [];
  // A TUI escreve a resposta com um marcador ("● ", "• ") e alinha as linhas seguintes com 2 espaços (a "calha"). Tirado o
  // marcador, tira-se também a calha: sem ela as frases quebradas pela largura da tela voltam a ser prosa e o tradutor
  // (e o religamento de quebras) as enxerga inteiras. Mais recuo que a calha (código, lista aninhada) continua recuado.
  let gutter = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const t = line.trim();
    // eco da pergunta: a linha do prompt do agente que repete o início do que foi enviado a ele...
    if (head && /^[❯>›]/.test(t) && t.replace(/\s+/g, " ").includes(head)) {
      // ...e as linhas seguintes quando a TUI quebrou o eco pela largura da tela ("... para que" / "ele serve.")
      let echoed = squash(t.replace(/^[❯>›]\s*/, "")).replace(/…$/, "");
      let j = i + 1;
      while (j < lines.length) {
        const next = lines[j]!.trim();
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
      kept.push(gutter && /^ {2}/.test(line) && /\S/.test(line) ? line.slice(2) : line);
    }
  }
  const out = kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return out || text.trim(); // se sobrar nada, devolve o texto como veio
}
