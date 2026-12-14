/**
 * O texto de uma resposta de agente vem da TELA do terminal: o próprio terminal (ou a TUI do agente) quebra as frases em
 * linhas de largura fixa, às vezes no meio de uma palavra. Traduzir cada linha separada gera lixo ("...antes. avisando-me.
 * ase antes de informar-me."), achado em teste ponta a ponta com o LM Studio real. Esta função religa só as quebras que
 * são do terminal, antes de traduzir. É conservadora: na dúvida NÃO junta (e o texto original nunca é alterado).
 */
const SENTENCE_END = /[.!?:;。！？)\]}"'`>]$/;
const NOT_PROSE = [
  /^\s{2,}\S/, // indentado: código, stack frame, citação
  /^\s*(?:\$|PS\s|>>>|#|\/\/|--|\*\*)/, // comando, comentário, markdown forte
  /^\s*(?:[-*•+]|\d+[.)])\s/, // item de lista
  /^[A-Za-z_.]*(?:Error|Exception|Warning)\b/, // mensagem de erro
  /^\s*(?:at\s|File\s")/, // stack trace
  /[─│╭╮╰╯┌┐└┘═║▌█]/u, // moldura de terminal
];

const letters = (s: string): number => (s.match(/\p{L}/gu) ?? []).length;
const isProse = (line: string): boolean => {
  const t = line.trim();
  if (t.length === 0) return false;
  if (NOT_PROSE.some((re) => re.test(line))) return false;
  return letters(t) / t.replace(/\s/g, "").length >= 0.5;
};

export function reflowTerminalText(text: string, width = 80): string {
  const w = Math.max(20, Math.floor(width));
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  for (const line of lines) {
    const prev = out.length > 0 ? out[out.length - 1]! : "";
    const joinable = out.length > 0 && isProse(prev) && isProse(line);
    if (joinable) {
      // quebra "dura": a linha anterior ocupa a largura inteira (o terminal cortou onde deu, até no meio da palavra)
      const hard = prev.length >= w;
      // quebra "mole": a TUI quebrou por palavras perto da margem e a frase não terminou
      const soft = prev.length >= Math.floor(w * 0.75) && !SENTENCE_END.test(prev.trimEnd());
      // pontuação no começo da linha seguinte cola na palavra anterior ("você" + ", como" → "você, como")
      const startsWithPunct = /^[,.;:!?)\]}»”’]/.test(line);
      if (hard && !SENTENCE_END.test(prev)) {
        const midWord = /\p{L}$/u.test(prev) && /^\p{L}/u.test(line);
        out[out.length - 1] = midWord || startsWithPunct ? prev + line : prev.trimEnd() + " " + line.trimStart();
        continue;
      }
      if (soft) {
        out[out.length - 1] = startsWithPunct ? prev.trimEnd() + line : prev.trimEnd() + " " + line.trimStart();
        continue;
      }
    }
    out.push(line);
  }
  return out.join("\n");
}
