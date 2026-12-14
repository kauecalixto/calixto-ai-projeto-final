// Consumo dos agentes (Claude Code, Codex, Antigravity) lido SÓ de arquivos locais que as próprias CLIs já gravam.
//
// Regras deste módulo (decisões de projeto):
//  - nunca lê credenciais, tokens de login nem chama serviço de rede;
//  - nunca devolve conteúdo de conversa: só contagens (tokens, mensagens, sessões) e datas;
//  - Claude: soma os `usage` de cada resposta nos transcritos `.jsonl` (entrada + saída + criação de cache; a leitura de
//    cache fica de fora, é barata e inflaria o número);
//  - Codex: sessões por data e, se a CLI gravou um limite (`rate_limits.primary.used_percent`), usa a porcentagem dela;
//  - Antigravity: as transcrições dele não trazem tokens que eu tenha confirmado, então conto sessões ativas pela data
//    de modificação do arquivo (sem abrir o conteúdo).
// A porcentagem, quando não vem da CLI, é "janela atual / seu pico dos últimos 7 dias" — não é o limite do plano
// (o plano não é legível localmente) e a interface diz isso.
import { createReadStream, existsSync, readdirSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

export type UsageProviderId = "claude" | "codex" | "antigravity";

export interface UsageProvider {
  id: UsageProviderId;
  available: boolean;
  unit: "tokens" | "sessions";
  /** Janela atual (5 h): tokens ou sessões. */
  recent: number;
  /** Mensagens do assistente na janela atual (só Claude). */
  messages: number;
  /** Últimos 7 dias, mesma unidade. */
  week: number;
  /** Maior janela de 5 h dos últimos 7 dias, mesma unidade. */
  peak: number;
  /** 0–100, ou null quando não há base para calcular. */
  percent: number | null;
  /** `cli`: porcentagem informada pela própria CLI; `peak`: janela atual ÷ pico semanal. */
  percentBasis: "cli" | "peak" | null;
  lastActivity: string | null;
}

export interface UsageSummary {
  generatedAt: string;
  providers: UsageProvider[];
}

export interface UsageOptions {
  home?: string;
  now?: number;
  /**
   * Pasta com os perfis do Windows vistos de dentro do WSL (`/mnt/c/Users`). Sem isso, no WSL o consumo ficaria sempre vazio,
   * porque o Claude Code, o Codex e o Antigravity gravam no perfil do Windows e não na pasta pessoal do Linux.
   * `undefined` = detecta sozinho (só no WSL e só quando `home` não foi passado); `null` = nunca.
   */
  windowsUsersDir?: string | null;
}

const WINDOW_MS = 5 * 3600_000;
const WEEK_MS = 7 * 24 * 3600_000;
const MAX_FILES = 400;
const CACHE_MS = 30_000;

let cache: { at: number; key: string; value: UsageSummary } | null = null;

async function listFiles(root: string, keep: (name: string) => boolean, sinceMs: number, depth = 0): Promise<Array<{ path: string; mtime: number }>> {
  if (depth > 6) return [];
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: Array<{ path: string; mtime: number }> = [];
  for (const entry of entries) {
    const full = join(root, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await listFiles(full, keep, sinceMs, depth + 1)));
    } else if (keep(entry.name)) {
      try {
        const st = await stat(full);
        if (st.mtimeMs >= sinceMs) out.push({ path: full, mtime: st.mtimeMs });
      } catch {
        // arquivo sumiu entre a listagem e o stat
      }
    }
    if (out.length > MAX_FILES * 4) break;
  }
  return out;
}

async function eachLine(path: string, onLine: (line: string) => void): Promise<void> {
  const rl = createInterface({ input: createReadStream(path, { encoding: "utf8" }), crlfDelay: Infinity });
  try {
    for await (const line of rl) onLine(line);
  } catch {
    // arquivo ilegível: ignora
  }
}

/** Maior soma de eventos numa janela deslizante de 5 h começando em cada evento. */
function peakOf(events: Array<{ t: number; v: number }>): number {
  const sorted = [...events].sort((a, b) => a.t - b.t);
  let peak = 0;
  let sum = 0;
  let j = 0;
  for (let i = 0; i < sorted.length; i++) {
    sum += sorted[i]!.v;
    while (sorted[i]!.t - sorted[j]!.t >= WINDOW_MS) sum -= sorted[j++]!.v;
    peak = Math.max(peak, sum);
  }
  return peak;
}

function finish(id: UsageProviderId, unit: "tokens" | "sessions", events: Array<{ t: number; v: number }>, now: number, messages: number, cliPercent: number | null): UsageProvider {
  const inWeek = events.filter((e) => e.t >= now - WEEK_MS && e.t <= now);
  const recent = inWeek.filter((e) => e.t >= now - WINDOW_MS).reduce((n, e) => n + e.v, 0);
  const week = inWeek.reduce((n, e) => n + e.v, 0);
  const peak = Math.max(peakOf(inWeek), recent);
  const last = inWeek.reduce((m, e) => Math.max(m, e.t), 0);
  let percent: number | null = null;
  let percentBasis: UsageProvider["percentBasis"] = null;
  if (cliPercent !== null) {
    percent = Math.round(Math.min(100, Math.max(0, cliPercent)));
    percentBasis = "cli";
  } else if (peak > 0) {
    percent = Math.round((recent / peak) * 100);
    percentBasis = "peak";
  }
  return { id, available: true, unit, recent, messages, week, peak, percent, percentBasis, lastActivity: last ? new Date(last).toISOString() : null };
}

const unavailable = (id: UsageProviderId, unit: "tokens" | "sessions"): UsageProvider => ({
  id, available: false, unit, recent: 0, messages: 0, week: 0, peak: 0, percent: null, percentBasis: null, lastActivity: null,
});

interface Collected {
  available: boolean;
  events: Array<{ t: number; v: number }>;
  /** Porcentagem informada pela CLI e a hora do arquivo de onde veio (vale a mais recente entre as pastas). */
  cli?: { percent: number; at: number };
}

async function collectClaude(home: string, now: number): Promise<Collected> {
  const root = join(process.env["CLAUDE_CONFIG_DIR"] || join(home, ".claude"), "projects");
  const files = (await listFiles(root, (n) => n.endsWith(".jsonl"), now - WEEK_MS)).sort((a, b) => b.mtime - a.mtime).slice(0, MAX_FILES);
  if (files.length === 0) {
    try {
      await stat(root);
    } catch {
      return { available: false, events: [] };
    }
  }
  // O mesmo pedido aparece várias vezes no transcrito (streaming): fica uma entrada por mensagem, a maior.
  const byMessage = new Map<string, { t: number; v: number }>();
  for (const file of files) {
    await eachLine(file.path, (line) => {
      if (!line.includes('"usage"')) return;
      try {
        const j = JSON.parse(line) as { timestamp?: string; requestId?: string; message?: { id?: string; usage?: Record<string, number> } };
        const u = j.message?.usage;
        const t = Date.parse(j.timestamp ?? "");
        if (!u || Number.isNaN(t)) return;
        const v = (u["input_tokens"] ?? 0) + (u["output_tokens"] ?? 0) + (u["cache_creation_input_tokens"] ?? 0);
        const key = `${j.message?.id ?? ""}:${j.requestId ?? ""}:${t}`;
        const prev = byMessage.get(key);
        if (!prev || v > prev.v) byMessage.set(key, { t, v });
      } catch {
        // linha que não é JSON: ignora
      }
    });
  }
  return { available: true, events: [...byMessage.values()] };
}

async function collectCodex(home: string, now: number): Promise<Collected> {
  const root = join(process.env["CODEX_HOME"] || join(home, ".codex"), "sessions");
  try {
    await stat(root);
  } catch {
    return { available: false, events: [] };
  }
  const files = (await listFiles(root, (n) => n.endsWith(".jsonl"), now - WEEK_MS)).sort((a, b) => b.mtime - a.mtime).slice(0, MAX_FILES);
  const events = files.map((f) => ({ t: f.mtime, v: 1 }));
  // Porcentagem informada pela própria CLI no arquivo mais novo, se ele for recente.
  let cli: Collected["cli"];
  const newest = files[0];
  if (newest && now - newest.mtime < WINDOW_MS) {
    await eachLine(newest.path, (line) => {
      if (!line.includes("rate_limits")) return;
      try {
        const j = JSON.parse(line) as { payload?: { rate_limits?: { primary?: { used_percent?: number } | null } } };
        const used = j.payload?.rate_limits?.primary?.used_percent;
        if (typeof used === "number") cli = { percent: used, at: newest.mtime };
      } catch {
        // ignora
      }
    });
  }
  return { available: true, events, ...(cli ? { cli } : {}) };
}

async function collectAntigravity(home: string, now: number): Promise<Collected> {
  const brain = join(home, ".gemini", "antigravity-cli", "brain");
  let sessions;
  try {
    sessions = await readdir(brain, { withFileTypes: true });
  } catch {
    return { available: false, events: [] };
  }
  const events: Array<{ t: number; v: number }> = [];
  for (const dir of sessions.filter((d) => d.isDirectory()).slice(0, MAX_FILES * 4)) {
    try {
      // só a data do arquivo da transcrição; o conteúdo nunca é aberto
      const st = await stat(join(brain, dir.name, ".system_generated", "logs", "transcript.jsonl"));
      if (st.mtimeMs >= now - WEEK_MS) events.push({ t: st.mtimeMs, v: 1 });
    } catch {
      // sessão sem transcrição
    }
  }
  return { available: true, events };
}

/** Junta o que várias pastas pessoais (a do Linux e a do Windows, no WSL) têm do mesmo agente. */
function merge(id: UsageProviderId, unit: "tokens" | "sessions", parts: Collected[], now: number): UsageProvider {
  const present = parts.filter((p) => p.available);
  if (present.length === 0) return unavailable(id, unit);
  const events = present.flatMap((p) => p.events);
  const messages = id === "claude" ? events.filter((e) => e.t >= now - WINDOW_MS && e.t <= now).length : 0;
  const cli = present.flatMap((p) => (p.cli ? [p.cli] : [])).sort((a, b) => b.at - a.at)[0];
  return finish(id, unit, events, now, messages, cli ? cli.percent : null);
}

/** Pastas pessoais do Windows vistas do WSL (um perfil por usuário que tenha dados de alguma das CLIs). */
function windowsHomes(usersDir: string): string[] {
  const SYSTEM = new Set(["public", "default", "default user", "all users"]);
  try {
    return readdirSync(usersDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith(".") && !SYSTEM.has(d.name.toLowerCase()))
      .map((d) => join(usersDir, d.name))
      .filter((h) => [".claude", ".codex", ".gemini"].some((dir) => existsSync(join(h, dir))));
  } catch {
    return [];
  }
}

const isWsl = (): boolean => process.platform === "linux" && process.env["CALIXTO_USAGE_WINDOWS_PROFILES"] !== "0" && Boolean(process.env["WSL_DISTRO_NAME"] || process.env["WSL_INTEROP"]);

export async function summarizeUsage(options: UsageOptions = {}): Promise<UsageSummary> {
  const home = options.home ?? homedir();
  const now = options.now ?? Date.now();
  const usersDir = options.windowsUsersDir === undefined ? (options.home === undefined && isWsl() ? "/mnt/c/Users" : null) : options.windowsUsersDir;
  const homes = [home, ...(usersDir ? windowsHomes(usersDir) : [])];
  const key = `${homes.join("+")}|${options.now ?? ""}`;
  if (!options.now && cache && cache.key === key && now - cache.at < CACHE_MS) return cache.value;
  const collected = await Promise.all(homes.map(async (h) => ({ claude: await collectClaude(h, now), codex: await collectCodex(h, now), antigravity: await collectAntigravity(h, now) })));
  const providers = [
    merge("claude", "tokens", collected.map((c) => c.claude), now),
    merge("codex", "sessions", collected.map((c) => c.codex), now),
    merge("antigravity", "sessions", collected.map((c) => c.antigravity), now),
  ];
  const value: UsageSummary = { generatedAt: new Date(now).toISOString(), providers };
  if (!options.now) cache = { at: now, key, value };
  return value;
}
