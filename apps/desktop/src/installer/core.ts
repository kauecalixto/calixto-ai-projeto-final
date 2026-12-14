// Núcleo do instalador do Calixto AI: verificações, cópia transacional com conferência de cada arquivo e troca com reversão.
// Só Node (sem Electron): é testado com falhas de verdade (arquivo adulterado, arquivo em uso, sem permissão, sem espaço).
// Sintaxe apagável do TypeScript (sem enum, sem parameter properties), imports com .ts.
import { createHash } from "node:crypto";
import { closeSync, createReadStream, createWriteStream, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statfsSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, normalize, parse, resolve, sep } from "node:path";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";

export type ErrorCode =
  | "NO_SPACE" // sem espaço no disco
  | "NO_PERMISSION" // sem permissão na pasta
  | "APP_RUNNING" // o Calixto está aberto
  | "FILES_IN_USE" // arquivos em uso por outro programa
  | "EXTRACT_FAILED" // falha ao copiar/extrair
  | "INTEGRITY" // arquivo do instalador não confere com o manifesto
  | "UPDATE_FAILED" // falha na troca da versão (a anterior foi restaurada)
  | "INCOMPLETE" // instalação incompleta
  | "BAD_TARGET" // pasta inválida
  | "NOT_EMPTY"; // a pasta tem outras coisas (não é uma instalação do Calixto)

export class InstallError extends Error {
  readonly code: ErrorCode;
  readonly technical: string;
  constructor(code: ErrorCode, technical: string) {
    super(`${code}: ${technical}`);
    this.name = "InstallError";
    this.code = code;
    this.technical = technical;
  }
}

export interface ManifestFile {
  readonly path: string; // relativo, com "/"
  readonly size: number;
  readonly sha256: string;
}
export interface Manifest {
  readonly version: string;
  readonly totalBytes: number;
  readonly files: readonly ManifestFile[];
}

/** Nomes que não fazem parte do app instalado (ficam só na pasta temporária do assistente). */
const NOT_INSTALLED = new Set(["manifest.json", ".wizard-ready", ".wizard-profile"]);

export function readManifest(payloadDir: string): Manifest {
  const raw = JSON.parse(readFileSync(join(payloadDir, "manifest.json"), "utf8")) as Manifest;
  if (!raw || !Array.isArray(raw.files) || typeof raw.version !== "string") throw new InstallError("INCOMPLETE", "manifest.json inválido");
  for (const f of raw.files) {
    // o manifesto vem do pacote, mas nada dele pode apontar para fora da pasta de destino
    if (typeof f.path !== "string" || f.path.startsWith("/") || f.path.split("/").includes("..") || /^[A-Za-z]:/.test(f.path)) {
      throw new InstallError("INTEGRITY", `caminho inválido no manifesto: ${String(f.path)}`);
    }
  }
  return raw;
}

/** Mapeia um erro do sistema de arquivos para um código que o assistente sabe explicar. */
export function classify(err: unknown, fallback: ErrorCode = "EXTRACT_FAILED"): InstallError {
  if (err instanceof InstallError) return err;
  const e = err as NodeJS.ErrnoException;
  const msg = `${e?.code ?? "?"} ${e?.syscall ?? ""} ${e?.path ?? ""} ${e?.message ?? String(err)}`.trim();
  switch (e?.code) {
    case "ENOSPC":
      return new InstallError("NO_SPACE", msg);
    case "EACCES":
    case "EROFS":
      return new InstallError("NO_PERMISSION", msg);
    case "EPERM":
    case "EBUSY":
    case "ENOTEMPTY":
      return new InstallError("FILES_IN_USE", msg);
    default:
      return new InstallError(fallback, msg);
  }
}

export interface TargetCheck {
  readonly ok: boolean;
  readonly code?: ErrorCode;
  readonly technical?: string;
  readonly freeBytes: number;
  readonly requiredBytes: number;
  readonly existingVersion: string | null; // versão instalada nessa pasta (atualização)
  readonly resolved: string;
}

export interface CheckDeps {
  readonly statfs?: (p: string) => { bavail: number; bsize: number };
}

const DRIVE_ROOT = /^[A-Za-z]:[\\/]?$/;

/** Versão de um app já instalado na pasta (lê o BUILD-INFO.json do app), ou null. */
export function installedVersion(dir: string): string | null {
  try {
    if (!existsSync(join(dir, "Calixto.exe"))) return null;
    const info = JSON.parse(readFileSync(join(dir, "resources", "app", "BUILD-INFO.json"), "utf8")) as { version?: string };
    return typeof info.version === "string" ? info.version : "?";
  } catch {
    return existsSync(join(dir, "Calixto.exe")) ? "?" : null;
  }
}

/** Confere pasta de destino: caminho válido, permissão de escrita, espaço livre e que não vai atropelar uma pasta alheia. */
export function checkTarget(dirInput: string, requiredBytes: number, deps: CheckDeps = {}): TargetCheck {
  const resolved = resolve(normalize(dirInput.trim()));
  const base = { freeBytes: 0, requiredBytes, existingVersion: null as string | null, resolved };
  const bad = (code: ErrorCode, technical: string, extra: Partial<TargetCheck> = {}): TargetCheck => ({ ...base, ok: false, code, technical, ...extra });

  // o caminho INFORMADO precisa ser absoluto (resolver antes transformaria "pasta\x" em algo dentro da pasta atual)
  if (!dirInput.trim() || !/^[A-Za-z]:[\\/]/.test(dirInput.trim()) || resolved.includes("\0")) return bad("BAD_TARGET", "caminho vazio, relativo ou inválido");
  if (DRIVE_ROOT.test(resolved) || parse(resolved).root === resolved) return bad("BAD_TARGET", "raiz de unidade");
  const winDir = (process.env["SystemRoot"] ?? "C:\\Windows").toLowerCase();
  if (resolved.toLowerCase() === winDir || resolved.toLowerCase().startsWith(winDir + sep)) return bad("BAD_TARGET", "pasta do sistema");

  const existingVersion = installedVersion(resolved);
  // uma pasta que já tem outras coisas e não é um Calixto: nunca se instala por cima (a atualização apaga a pasta antiga)
  if (existsSync(resolved)) {
    let entries: string[] = [];
    try {
      entries = readdirSync(resolved);
    } catch (err) {
      return bad(classify(err, "BAD_TARGET").code, String(err));
    }
    if (entries.length > 0 && existingVersion === null) return bad("NOT_EMPTY", `a pasta contém ${entries.length} item(ns) que não são do Calixto`);
  }

  // permissão: cria e apaga um arquivo de teste na pasta (ou no primeiro ancestral que existe, se a pasta ainda não existe)
  let probeDir = resolved;
  while (!existsSync(probeDir)) {
    const up = dirname(probeDir);
    if (up === probeDir) return bad("BAD_TARGET", "nenhuma pasta existente no caminho");
    probeDir = up;
  }
  if (!statSync(probeDir).isDirectory()) return bad("BAD_TARGET", "o caminho aponta para um arquivo");
  const probe = join(probeDir, `.calixto-write-test-${process.pid}-${Date.now()}`);
  try {
    writeFileSync(probe, "x");
    unlinkSync(probe);
  } catch (err) {
    return bad(classify(err, "NO_PERMISSION").code === "NO_SPACE" ? "NO_SPACE" : "NO_PERMISSION", String(err), { existingVersion });
  }

  let freeBytes = 0;
  try {
    const s = (deps.statfs ?? ((p: string) => statfsSync(p)))(probeDir);
    freeBytes = Number(s.bavail) * Number(s.bsize);
  } catch {
    freeBytes = Number.MAX_SAFE_INTEGER; // sem como medir: não bloqueia por isso
  }
  // a cópia é feita ao lado da versão antiga e só depois troca: precisa de espaço para as duas ao mesmo tempo (+30% de folga)
  const need = Math.ceil(requiredBytes * 1.3);
  if (freeBytes < need) return bad("NO_SPACE", `livre ${freeBytes}, necessário ${need}`, { freeBytes, existingVersion });
  return { ...base, ok: true, freeBytes, existingVersion };
}

/** A versão instalada está rodando? (um executável em uso no Windows não abre para escrita.) */
export function appRunningIn(dir: string): boolean {
  const exe = join(dir, "Calixto.exe");
  if (!existsSync(exe)) return false;
  try {
    closeSync(openSync(exe, "r+"));
    return false;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code === "EBUSY" || code === "EPERM" || code === "EACCES" || code === "ETXTBSY";
  }
}

export interface Progress {
  readonly stage: "verify" | "copy" | "swap" | "cleanup";
  readonly doneBytes: number;
  readonly totalBytes: number;
  readonly file?: string;
}

export interface InstallOptions {
  readonly payloadDir: string;
  readonly manifest: Manifest;
  readonly dest: string;
  readonly onProgress?: (p: Progress) => void;
  readonly log?: (line: string) => void;
}

function rmRetry(p: string, tries = 10): void {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      rmSync(p, { recursive: true, force: true });
      if (!existsSync(p)) return;
    } catch (err) {
      last = err;
    }
    const end = Date.now() + 250;
    while (Date.now() < end) {
      /* espera curta e síncrona entre as tentativas (antivírus/indexador soltando o arquivo) */
    }
  }
  if (existsSync(p) && last) throw last;
}

/** Copia um arquivo calculando o SHA-256 do que está sendo gravado; falha se não for o do manifesto. */
async function copyVerified(src: string, dst: string, expected: ManifestFile, onBytes: (n: number) => void): Promise<void> {
  mkdirSync(dirname(dst), { recursive: true });
  const hash = createHash("sha256");
  let seen = 0;
  const tap = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      hash.update(chunk);
      seen += chunk.length;
      onBytes(chunk.length);
      cb(null, chunk);
    },
  });
  await pipeline(createReadStream(src), tap, createWriteStream(dst));
  const got = hash.digest("hex");
  if (seen !== expected.size || got !== expected.sha256) {
    throw new InstallError("INTEGRITY", `${expected.path}: esperado ${expected.sha256.slice(0, 12)}…/${expected.size} B, obtido ${got.slice(0, 12)}…/${seen} B`);
  }
}

/**
 * Instala em `dest` de forma transacional:
 *   1) copia tudo para `dest.new`, conferindo o SHA-256 de cada arquivo contra o manifesto;
 *   2) se `dest` já existe, renomeia para `dest.old`; renomeia `dest.new` para `dest`;
 *   3) apaga `dest.old`.
 * Qualquer falha antes do passo 2 só apaga `dest.new` (a instalação anterior nem foi tocada). Falha no passo 2 restaura `dest.old`.
 * Os dados do usuário não ficam na pasta do programa (ficam no perfil), então a troca nunca encosta neles.
 */
export async function installFiles(o: InstallOptions): Promise<{ updated: boolean }> {
  const log = o.log ?? (() => undefined);
  const dest = resolve(o.dest);
  const staging = `${dest}.new`;
  const backup = `${dest}.old`;
  const total = o.manifest.totalBytes;

  // restos de uma tentativa anterior que foi interrompida: se a instalação sumiu e há backup, ele é a instalação
  if (!existsSync(dest) && existsSync(backup)) {
    log(`recuperando a instalação anterior de ${backup}`);
    renameSync(backup, dest);
  }
  // O Windows deixa renomear a pasta de um executável em uso: a versão nova entraria e a antiga seguiria rodando de dentro do .old
  // (que nunca mais poderia ser apagado). Por isso a troca é recusada aqui, sem depender de quem chama.
  if (existsSync(dest) && appRunningIn(dest)) throw new InstallError("APP_RUNNING", `${join(dest, "Calixto.exe")} está em uso`);
  rmRetry(staging);
  if (existsSync(backup)) rmRetry(backup);

  let done = 0;
  try {
    for (const f of o.manifest.files) {
      if (NOT_INSTALLED.has(f.path)) continue;
      const target = join(staging, ...f.path.split("/"));
      await copyVerified(join(o.payloadDir, ...f.path.split("/")), target, f, (n) => {
        done += n;
        o.onProgress?.({ stage: "copy", doneBytes: done, totalBytes: total, file: f.path });
      });
    }
  } catch (err) {
    log(`falha na cópia: ${String(err)}`);
    try {
      rmRetry(staging);
    } catch {
      /* o log já tem o motivo; o resto é limpo na próxima tentativa */
    }
    throw classify(err, "EXTRACT_FAILED");
  }

  // conferência final: tudo o que o manifesto lista está lá, com o tamanho certo
  for (const f of o.manifest.files) {
    if (NOT_INSTALLED.has(f.path)) continue;
    const p = join(staging, ...f.path.split("/"));
    if (!existsSync(p) || statSync(p).size !== f.size) {
      rmRetry(staging);
      throw new InstallError("INCOMPLETE", `faltando ou incompleto: ${f.path}`);
    }
  }

  o.onProgress?.({ stage: "swap", doneBytes: total, totalBytes: total });
  const had = existsSync(dest);
  try {
    if (had) renameSync(dest, backup);
    renameSync(staging, dest);
  } catch (err) {
    log(`falha na troca: ${String(err)}`);
    // desfaz: a versão anterior volta para o lugar e o preparo é apagado
    try {
      if (had && !existsSync(dest) && existsSync(backup)) renameSync(backup, dest);
    } catch (undo) {
      log(`ATENÇÃO: não foi possível restaurar a versão anterior: ${String(undo)}`);
    }
    try {
      rmRetry(staging);
    } catch {
      /* ignora */
    }
    const c = classify(err, "UPDATE_FAILED");
    throw new InstallError(had && c.code !== "FILES_IN_USE" && c.code !== "NO_PERMISSION" ? "UPDATE_FAILED" : c.code, c.technical);
  }
  o.onProgress?.({ stage: "cleanup", doneBytes: total, totalBytes: total });
  try {
    if (had) rmRetry(backup);
  } catch (err) {
    log(`aviso: a versão anterior não pôde ser apagada de ${backup}: ${String(err)}`);
  }
  return { updated: had };
}

/** Texto curto de uso em testes e no log. */
export const humanBytes = (n: number): string => (n >= 1073741824 ? `${(n / 1073741824).toFixed(1)} GB` : `${Math.round(n / 1048576)} MB`);
