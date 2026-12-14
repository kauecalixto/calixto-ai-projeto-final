// Formatos regionais da interface: números, tamanhos, datas, horas e tempo relativo no idioma escolhido.
// Tudo passa por Intl (ICU do Electron): separador decimal, ordem dia/mês/ano, 12h/24h e "há 5 min" vêm da região, não de texto fixo.
// As funções recebem a etiqueta de região (pt-BR, en-US, ja-JP…) e nunca lançam: com valor inválido devolvem texto vazio ou o número cru.

const FALLBACK = "pt-BR";

function safeTag(tag) {
  try {
    return Intl.getCanonicalLocales(String(tag || FALLBACK))[0] ?? FALLBACK;
  } catch {
    return FALLBACK;
  }
}

/** 1.234,5 em pt-BR, 1,234.5 em en-US, 1 234,5 em fr-FR. */
export function formatNumber(tag, n, opts) {
  const v = Number(n);
  if (!Number.isFinite(v)) return String(n);
  return v.toLocaleString(safeTag(tag), opts);
}

/** Tamanho de arquivo: o número segue a região; as unidades (B, kB, MB) são internacionais. */
export function formatBytes(tag, n) {
  const v = Number(n);
  if (!Number.isFinite(v) || v < 0) return "";
  if (v < 1024) return `${formatNumber(tag, v)} B`;
  if (v < 1024 * 1024) return `${formatNumber(tag, v / 1024, { maximumFractionDigits: 1 })} kB`;
  return `${formatNumber(tag, v / 1024 / 1024, { maximumFractionDigits: 1 })} MB`;
}

function asDate(ts) {
  if (ts === null || ts === undefined || ts === "" || typeof ts === "boolean") return null; // new Date(null) seria 1970
  const d = ts instanceof Date ? ts : new Date(ts);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Data e hora completas na região (ex.: 18/11/2026 14:05, 11/18/2026, 2:05 PM, 2026/11/18 14:05). `timeZone` só para testes. */
export function formatDateTime(tag, ts, timeZone) {
  const d = asDate(ts);
  if (!d) return "";
  return new Intl.DateTimeFormat(safeTag(tag), { dateStyle: "short", timeStyle: "short", ...(timeZone ? { timeZone } : {}) }).format(d);
}

export function formatDate(tag, ts, timeZone) {
  const d = asDate(ts);
  if (!d) return "";
  return new Intl.DateTimeFormat(safeTag(tag), { dateStyle: "medium", ...(timeZone ? { timeZone } : {}) }).format(d);
}

export function formatTime(tag, ts, timeZone) {
  const d = asDate(ts);
  if (!d) return "";
  return new Intl.DateTimeFormat(safeTag(tag), { timeStyle: "short", ...(timeZone ? { timeZone } : {}) }).format(d);
}

/** "há 5 min" / "5 minutes ago" / "5分前": `ts` é um instante (ISO ou ms), `now` só para testes. */
export function formatRelative(tag, ts, now = Date.now()) {
  const d = asDate(ts);
  if (!d) return "";
  const rtf = new Intl.RelativeTimeFormat(safeTag(tag), { numeric: "auto", style: "short" });
  const min = Math.max(0, Math.floor((now - d.getTime()) / 60_000)); // 30 s ainda é "agora", não "1 min"
  if (min < 1) return rtf.format(0, "second"); // "agora" / "now" / "今"
  if (min < 60) return rtf.format(-min, "minute");
  if (min < 24 * 60) return rtf.format(-Math.round(min / 60), "hour");
  return rtf.format(-Math.round(min / 1440), "day");
}
