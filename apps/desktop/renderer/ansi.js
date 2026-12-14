/**
 * Secure ANSI to DOM parser.
 * Converts ANSI escape sequences into styled DOM elements without innerHTML.
 * Protects against XSS by strictly using textContent and CSS classes.
 */

const ANSI_COLOR_MAP = {
  30: "ansi-black",
  31: "ansi-red",
  32: "ansi-green",
  33: "ansi-yellow",
  34: "ansi-blue",
  35: "ansi-magenta",
  36: "ansi-cyan",
  37: "ansi-white",
  90: "ansi-bright-black",
  91: "ansi-bright-red",
  92: "ansi-bright-green",
  93: "ansi-bright-yellow",
  94: "ansi-bright-blue",
  95: "ansi-bright-magenta",
  96: "ansi-bright-cyan",
  97: "ansi-bright-white",
};

const ANSI_BG_MAP = {
  40: "ansi-bg-black",
  41: "ansi-bg-red",
  42: "ansi-bg-green",
  43: "ansi-bg-yellow",
  44: "ansi-bg-blue",
  45: "ansi-bg-magenta",
  46: "ansi-bg-cyan",
  47: "ansi-bg-white",
  100: "ansi-bg-black",
  101: "ansi-bg-red",
  102: "ansi-bg-green",
  103: "ansi-bg-yellow",
  104: "ansi-bg-blue",
  105: "ansi-bg-magenta",
  106: "ansi-bg-cyan",
  107: "ansi-bg-white",
};

export function renderAnsiToDom(rawText, containerElement, highlightQuery = "") {
  containerElement.replaceChildren();

  // Clean CR/LF
  const text = rawText
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");

  const regex = /\x1B\[([0-9;]*)m/g;
  let lastIndex = 0;
  let match;

  let currentFg = "";
  let currentBg = "";
  let isBold = false;
  let isDim = false;
  let isItalic = false;
  let isUnderline = false;

  function appendChunk(chunk) {
    if (!chunk) return;

    if (highlightQuery && highlightQuery.trim()) {
      const q = highlightQuery.toLowerCase();
      const parts = chunk.split(new RegExp(`(${escapeRegex(highlightQuery)})`, "gi"));
      for (const part of parts) {
        if (!part) continue;
        const span = document.createElement("span");
        applyStyles(span);
        if (part.toLowerCase() === q) {
          span.classList.add("terminal-search-highlight");
        }
        span.textContent = part;
        containerElement.appendChild(span);
      }
    } else {
      const span = document.createElement("span");
      applyStyles(span);
      span.textContent = chunk;
      containerElement.appendChild(span);
    }
  }

  function applyStyles(el) {
    if (currentFg) el.classList.add(currentFg);
    if (currentBg) el.classList.add(currentBg);
    if (isBold) el.classList.add("ansi-bold");
    if (isDim) el.classList.add("ansi-dim");
    if (isItalic) el.classList.add("ansi-italic");
    if (isUnderline) el.classList.add("ansi-underline");
  }

  while ((match = regex.exec(text)) !== null) {
    const chunk = text.slice(lastIndex, match.index);
    appendChunk(chunk);
    lastIndex = regex.lastIndex;

    const codes = match[1] ? match[1].split(";").map((n) => parseInt(n, 10)) : [0];
    for (let i = 0; i < codes.length; i++) {
      const code = codes[i];
      if (code === 0) {
        currentFg = "";
        currentBg = "";
        isBold = false;
        isDim = false;
        isItalic = false;
        isUnderline = false;
      } else if (code === 1) {
        isBold = true;
      } else if (code === 2) {
        isDim = true;
      } else if (code === 3) {
        isItalic = true;
      } else if (code === 4) {
        isUnderline = true;
      } else if (code === 22) {
        isBold = false;
        isDim = false;
      } else if (code === 23) {
        isItalic = false;
      } else if (code === 24) {
        isUnderline = false;
      } else if (code >= 30 && code <= 37) {
        currentFg = ANSI_COLOR_MAP[code] || "";
      } else if (code === 39) {
        currentFg = "";
      } else if (code >= 40 && code <= 47) {
        currentBg = ANSI_BG_MAP[code] || "";
      } else if (code === 49) {
        currentBg = "";
      } else if (code >= 90 && code <= 97) {
        currentFg = ANSI_COLOR_MAP[code] || "";
      } else if (code >= 100 && code <= 107) {
        currentBg = ANSI_BG_MAP[code] || "";
      } else if (code === 38 && codes[i + 1] === 5) {
        // 256 colors foreground
        const color256 = codes[i + 2];
        if (color256 !== undefined) {
          currentFg = get256ColorClass(color256);
          i += 2;
        }
      }
    }
  }

  appendChunk(text.slice(lastIndex));
}

function escapeRegex(string) {
  return string.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function get256ColorClass(code) {
  if (code < 16) {
    const std = [30, 31, 32, 33, 34, 35, 36, 37, 90, 91, 92, 93, 94, 95, 96, 97];
    return ANSI_COLOR_MAP[std[code]] || "";
  }
  if (code >= 232) {
    return "ansi-white";
  }
  return "ansi-cyan";
}
