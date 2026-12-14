// Skills escolhidas pelo usuário: o Calixto NÃO traz skill nenhuma pronta. O usuário aponta uma pasta com um
// `SKILL.md` e decide em quais ferramentas (Claude Code, Agent Skills, Antigravity, Hermes) instalar uma cópia.
//
// Segurança (decisões de projeto):
//  - os destinos são pastas FIXAS (as mesmas que essas ferramentas já leem por convenção); o renderer nunca escolhe o
//    destino, só o nome da skill (validado) e qual dos 4 destinos;
//  - a origem precisa ter `SKILL.md`, no máximo 5 MB e 300 arquivos, e NENHUM link simbólico/junção (evita copiar, por
//    engano, arquivos de fora da pasta escolhida);
//  - cada cópia leva um arquivo-marca `.calixto-skill`: só o que tem a marca é sobrescrito ou removido por nós.
//    Uma skill de mesmo nome que o usuário já tinha NUNCA é tocada.
import { cp, lstat, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { ValidationError } from "@calixto/core";

export const SKILL_TARGETS = [
  { id: "claude", label: "Claude Code", display: "~/.claude/skills", parts: [".claude", "skills"] },
  { id: "agents", label: "Agent Skills", display: "~/.agents/skills", parts: [".agents", "skills"] },
  { id: "antigravity", label: "Antigravity", display: "~/.gemini/config/skills", parts: [".gemini", "config", "skills"] },
  { id: "hermes", label: "Hermes", display: "~/.hermes/skills", parts: [".hermes", "skills"] },
] as const;

export type SkillTargetId = (typeof SKILL_TARGETS)[number]["id"];

export const SKILL_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const MARKER = ".calixto-skill";
const LEGACY_MARKER = ".opencanvas-skill"; // cópias feitas antes da mudança de nome
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_FILES = 300;
const MAX_DEPTH = 6;

export interface SkillInfo {
  name: string;
  description: string;
  files: number;
  bytes: number;
}

export interface InstalledSkill {
  name: string;
  /** Instalada pelo Calixto (tem a marca): só essas podem ser atualizadas ou removidas por aqui. */
  managed: boolean;
  /** Pasta de origem registrada na marca (só para as gerenciadas). */
  source: string | null;
}

export interface SkillTargetStatus {
  id: SkillTargetId;
  label: string;
  path: string;
  rootExists: boolean;
  skills: InstalledSkill[];
}

const root = (home: string, parts: readonly string[]): string => join(home, ...parts);
const target = (id: SkillTargetId) => {
  const t = SKILL_TARGETS.find((x) => x.id === id);
  if (!t) throw new ValidationError(`destino de skill desconhecido: ${id}`);
  return t;
};

/** Frontmatter simples (`chave: valor` entre dois `---`): só `name` e `description`, sem interpretar YAML de verdade. */
function frontmatter(text: string): { name?: string; description?: string } {
  const lines = text.replace(/^﻿/, "").replace(/\r\n/g, "\n").split("\n");
  if (lines[0]?.trim() !== "---") return {};
  const out: { name?: string; description?: string } = {};
  for (let i = 1; i < lines.length && lines[i]!.trim() !== "---"; i++) {
    const m = /^(name|description):\s*(.*)$/.exec(lines[i]!);
    if (m) out[m[1] as "name" | "description"] = m[2]!.trim().replace(/^["']|["']$/g, "");
  }
  return out;
}

function sanitizeName(raw: string): string {
  const name = raw.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[^a-z0-9]+|-+$/g, "").slice(0, 64);
  return name;
}

/** Percorre a pasta contando arquivos/bytes e recusando links, excesso de tamanho e profundidade. */
async function scan(dir: string, depth = 0, acc = { files: 0, bytes: 0 }): Promise<{ files: number; bytes: number }> {
  if (depth > MAX_DEPTH) throw new ValidationError("a pasta da skill tem subpastas demais");
  for (const entry of await readdir(dir)) {
    const full = join(dir, entry);
    const st = await lstat(full);
    if (st.isSymbolicLink()) throw new ValidationError(`a skill não pode conter links simbólicos (${entry})`);
    if (st.isDirectory()) {
      await scan(full, depth + 1, acc);
    } else if (st.isFile()) {
      acc.files++;
      acc.bytes += st.size;
      if (acc.files > MAX_FILES) throw new ValidationError(`a skill tem arquivos demais (máximo ${MAX_FILES})`);
      if (acc.bytes > MAX_BYTES) throw new ValidationError("a skill é grande demais (máximo 5 MB)");
    } else {
      throw new ValidationError(`tipo de arquivo não suportado na skill (${entry})`);
    }
  }
  return acc;
}

/** Confere uma pasta de skill e devolve o que seria instalado (nome, descrição, tamanho). Não grava nada. */
export async function inspectSkill(source: string): Promise<SkillInfo> {
  const dir = resolve(source);
  let st;
  try {
    st = await lstat(dir);
  } catch {
    throw new ValidationError("a pasta da skill não existe");
  }
  if (st.isSymbolicLink() || !st.isDirectory()) throw new ValidationError("escolha uma pasta (não um arquivo ou atalho)");
  let skillMd: string;
  try {
    skillMd = await readFile(join(dir, "SKILL.md"), "utf8");
  } catch {
    throw new ValidationError("a pasta não tem um arquivo SKILL.md");
  }
  const { files, bytes } = await scan(dir);
  const fm = frontmatter(skillMd);
  const name = sanitizeName(fm.name || basename(dir));
  if (!SKILL_NAME.test(name)) throw new ValidationError("não foi possível tirar um nome válido da skill (use letras minúsculas, números, - . _)");
  return { name, description: (fm.description ?? "").slice(0, 300), files, bytes };
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function statusOf(home: string, t: (typeof SKILL_TARGETS)[number]): Promise<SkillTargetStatus> {
  const base = root(home, t.parts);
  const skills: InstalledSkill[] = [];
  let entries: string[] = [];
  try {
    entries = await readdir(base);
  } catch {
    entries = [];
  }
  for (const name of entries.sort()) {
    const dir = join(base, name);
    try {
      if (!(await stat(dir)).isDirectory() || !(await exists(join(dir, "SKILL.md")))) continue;
    } catch {
      continue;
    }
    let source: string | null = null;
    let managed = false;
    try {
      const markFile = (await exists(join(dir, MARKER))) ? MARKER : LEGACY_MARKER;
      const mark = JSON.parse(await readFile(join(dir, markFile), "utf8")) as { source?: unknown };
      managed = true;
      source = typeof mark.source === "string" ? mark.source : null;
    } catch {
      // sem marca (ou marca ilegível): é do usuário
    }
    skills.push({ name, managed, source });
  }
  return { id: t.id, label: t.label, path: t.display, rootExists: await exists(base), skills };
}

async function isManaged(dir: string): Promise<boolean> {
  return (await exists(join(dir, MARKER))) || (await exists(join(dir, LEGACY_MARKER)));
}

export async function skillsStatus(options: { home?: string } = {}): Promise<SkillTargetStatus[]> {
  const home = options.home ?? homedir();
  return Promise.all(SKILL_TARGETS.map((t) => statusOf(home, t)));
}

/** Copia a skill escolhida para a pasta de skills de uma ferramenta. */
export async function installSkill(source: string, targetId: SkillTargetId, options: { home?: string } = {}): Promise<SkillTargetStatus> {
  const home = options.home ?? homedir();
  const t = target(targetId);
  const info = await inspectSkill(source);
  const dest = join(root(home, t.parts), info.name);
  if (resolve(source) === dest) throw new ValidationError("essa skill já está na pasta de destino");
  if (await exists(dest)) {
    if (!(await isManaged(dest))) {
      throw new ValidationError(`já existe uma skill chamada "${info.name}" em ${t.display} que não foi instalada pelo Calixto; ela não foi alterada`);
    }
    await rm(dest, { recursive: true, force: true }); // é nossa: atualiza
  }
  await mkdir(root(home, t.parts), { recursive: true });
  await cp(resolve(source), dest, { recursive: true, filter: (src) => basename(src) !== MARKER && basename(src) !== LEGACY_MARKER });
  await writeFile(join(dest, MARKER), JSON.stringify({ source: resolve(source), installedAt: new Date().toISOString() }), "utf8");
  return statusOf(home, t);
}

/** Remove uma skill instalada por nós (com marca). Skill do usuário nunca é removida por aqui. */
export async function removeSkill(name: string, targetId: SkillTargetId, options: { home?: string } = {}): Promise<SkillTargetStatus> {
  const home = options.home ?? homedir();
  const t = target(targetId);
  if (!SKILL_NAME.test(name)) throw new ValidationError("nome de skill inválido");
  const dir = join(root(home, t.parts), name);
  if (await exists(dir)) {
    if (!(await isManaged(dir))) throw new ValidationError(`"${name}" em ${t.display} não foi instalada pelo Calixto; remova-a você mesmo`);
    await rm(dir, { recursive: true, force: true });
  }
  return statusOf(home, t);
}
