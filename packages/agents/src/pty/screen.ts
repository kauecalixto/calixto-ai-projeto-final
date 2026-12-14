/**
 * Minimal terminal screen renderer: replays raw PTY output (cursor moves, erases, scrolling) into plain text lines.
 * Agent CLIs such as Claude Code and Antigravity are full-screen TUIs that repaint with cursor positioning, so just
 * stripping escape sequences glues words together ("Quicksafetycheck"). This keeps what a person would SEE.
 *
 * Deliberately small: no colours, no wide-character widths, no alternate-screen semantics. Not a general emulator.
 */
const ESC = "\u001b";
const BEL = "\u0007";

export interface RenderedScreen {
  /** Scrolled-off lines followed by the visible screen, trailing blank lines removed. */
  lines: string[];
}

export function renderScreen(raw: string, cols = 80, rows = 24, historyLimit = 2000): RenderedScreen {
  const width = Math.max(20, cols);
  const height = Math.max(5, rows);
  const history: string[] = [];
  let screen: string[][] = Array.from({ length: height }, () => []);
  let row = 0;
  let col = 0;
  let savedRow = 0;
  let savedCol = 0;
  let pendingWrap = false;

  const blank = () => [] as string[];
  const scrollUp = () => {
    const gone = screen.shift() ?? [];
    history.push(gone.join("").replace(/\s+$/, ""));
    if (history.length > historyLimit) history.shift();
    screen.push(blank());
  };
  const lineFeed = () => {
    if (row >= height - 1) scrollUp();
    else row++;
  };
  const put = (ch: string) => {
    if (pendingWrap) {
      col = 0;
      lineFeed();
      pendingWrap = false;
    }
    const line = screen[row]!;
    while (line.length < col) line.push(" ");
    line[col] = ch;
    if (col >= width - 1) pendingWrap = true;
    else col++;
  };
  const eraseLine = (mode: number) => {
    const line = screen[row]!;
    if (mode === 0) line.length = Math.min(line.length, col);
    else if (mode === 1) for (let i = 0; i <= col && i < line.length; i++) line[i] = " ";
    else screen[row] = [];
  };
  const eraseDisplay = (mode: number) => {
    if (mode === 0) {
      eraseLine(0);
      for (let r = row + 1; r < height; r++) screen[r] = [];
    } else if (mode === 1) {
      for (let r = 0; r < row; r++) screen[r] = [];
      eraseLine(1);
    } else {
      screen = Array.from({ length: height }, () => []);
    }
  };
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (ch === ESC) {
      const next = raw[i + 1];
      if (next === "[") {
        let j = i + 2;
        let params = "";
        while (j < raw.length && /[0-9;?<>=!" ]/.test(raw[j]!)) params += raw[j++];
        const final = raw[j];
        i = j;
        if (final === undefined || params.startsWith("?") || params.startsWith(">") || params.startsWith("<") || params.startsWith("=")) continue;
        const n = params.split(";").map((p) => (p === "" ? NaN : Number(p)));
        const a = Number.isNaN(n[0]!) ? undefined : n[0]!;
        const b = Number.isNaN(n[1] ?? NaN) ? undefined : n[1]!;
        pendingWrap = false;
        switch (final) {
          case "A": row = clamp(row - (a || 1), 0, height - 1); break;
          case "B": row = clamp(row + (a || 1), 0, height - 1); break;
          case "C": col = clamp(col + (a || 1), 0, width - 1); break;
          case "D": col = clamp(col - (a || 1), 0, width - 1); break;
          case "E": row = clamp(row + (a || 1), 0, height - 1); col = 0; break;
          case "F": row = clamp(row - (a || 1), 0, height - 1); col = 0; break;
          case "G": col = clamp((a || 1) - 1, 0, width - 1); break;
          case "d": row = clamp((a || 1) - 1, 0, height - 1); break;
          case "H":
          case "f":
            row = clamp((a || 1) - 1, 0, height - 1);
            col = clamp((b || 1) - 1, 0, width - 1);
            break;
          case "J": eraseDisplay(a ?? 0); break;
          case "K": eraseLine(a ?? 0); break;
          case "X": {
            const line = screen[row]!;
            for (let k = 0; k < (a || 1); k++) if (col + k < line.length) line[col + k] = " ";
            break;
          }
          case "P": screen[row]!.splice(col, a || 1); break;
          case "@": screen[row]!.splice(col, 0, ...Array((a || 1)).fill(" ")); break;
          case "S": for (let k = 0; k < (a || 1); k++) scrollUp(); break;
          case "T":
            for (let k = 0; k < (a || 1); k++) {
              screen.pop();
              screen.unshift(blank());
            }
            break;
          default: break; // colours (m), modes (h/l), scroll region (r), reports (n)... do not change the text
        }
      } else if (next === "]") {
        let j = i + 2;
        while (j < raw.length && raw[j] !== BEL && !(raw[j] === ESC && raw[j + 1] === "\\")) j++;
        i = raw[j] === ESC ? j + 1 : j;
      } else if (next === "7") { savedRow = row; savedCol = col; i++; }
      else if (next === "8") { row = savedRow; col = savedCol; i++; }
      else if (next === "M") { row = Math.max(0, row - 1); i++; }
      else if (next === "(" || next === ")" || next === "#") i += 2;
      else i++;
      continue;
    }
    if (ch === "\r") { col = 0; pendingWrap = false; continue; }
    if (ch === "\n") { lineFeed(); pendingWrap = false; continue; }
    if (ch === "\b") { col = Math.max(0, col - 1); pendingWrap = false; continue; }
    if (ch === "\t") { col = clamp((Math.floor(col / 8) + 1) * 8, 0, width - 1); continue; }
    if (ch < " " || ch === "\u007f") continue;
    put(ch);
  }

  const visible = screen.map((l) => l.join("").replace(/\s+$/, ""));
  const lines = [...history, ...visible];
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return { lines };
}

/** Lines of `after` that were not already present (as a multiset) in `before`, in order: "what the prompt added". */
export function newLines(before: string[], after: string[]): string[] {
  const seen = new Map<string, number>();
  for (const l of before) if (l.trim()) seen.set(l, (seen.get(l) ?? 0) + 1);
  const out: string[] = [];
  for (const l of after) {
    if (!l.trim()) continue;
    const left = seen.get(l) ?? 0;
    if (left > 0) seen.set(l, left - 1);
    else out.push(l);
  }
  return out;
}
