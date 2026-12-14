import { statSync, readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve, join, basename, relative } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { ForbiddenError, ValidationError } from "@calixto/core";

const execFileAsync = promisify(execFile);

export function resolveSafePath(baseDir: string, targetPath: string = ""): string {
  const normBase = resolve(baseDir);
  const cleanRel = targetPath.replace(/^[/\\]+/, "");
  const resolved = resolve(normBase, cleanRel);
  const rel = relative(normBase, resolved);
  if (rel.startsWith("..") || resolve(normBase, rel).toLowerCase() !== resolved.toLowerCase()) {
    throw new ForbiddenError("Acesso negado: tentativa de path traversal detectada.");
  }
  return resolved;
}

export function listFiles(root: string, relPath: string = "") {
  const targetDir = resolveSafePath(root, relPath);
  if (!existsSync(targetDir)) return { root, items: [] };

  const entries = readdirSync(targetDir, { withFileTypes: true });
  const items = entries.map((e) => {
    const fullPath = join(targetDir, e.name);
    let size = 0;
    let mtime = new Date().toISOString();
    try {
      const st = statSync(fullPath);
      size = st.size;
      mtime = st.mtime.toISOString();
    } catch {}
    return {
      name: e.name,
      path: relative(root, fullPath).replace(/\\/g, "/"),
      isDirectory: e.isDirectory(),
      size,
      mtime,
    };
  });
  return { root, items };
}

export function readFile(root: string, relPath: string, maxBytes = 100 * 1024) {
  const fullPath = resolveSafePath(root, relPath);
  if (!existsSync(fullPath)) throw new ValidationError(`Arquivo não encontrado: ${relPath}`);
  const st = statSync(fullPath);
  if (st.isDirectory()) throw new ValidationError(`Caminho é um diretório: ${relPath}`);

  const contentBuffer = readFileSync(fullPath);
  const size = contentBuffer.byteLength;
  const truncated = size > maxBytes;
  const content = contentBuffer.subarray(0, maxBytes).toString("utf-8");
  return { content, truncated, size };
}

export function writeFile(root: string, relPath: string, content: string) {
  const fullPath = resolveSafePath(root, relPath);
  const buf = Buffer.from(content, "utf-8");
  writeFileSync(fullPath, buf);
  return { written: buf.byteLength };
}

export async function gitStatus(root: string, relPath: string = "") {
  const targetDir = resolveSafePath(root, relPath);
  try {
    const { stdout } = await execFileAsync("git", ["status", "--porcelain=v1", "-b"], { cwd: targetDir });
    const lines = stdout.split("\n").filter((l) => l.trim().length > 0);
    let branch: string | null = null;
    const modifiedFiles: Array<{ path: string; status: string; staged: boolean }> = [];
    for (const line of lines) {
      if (line.startsWith("## ")) {
        // `## main...origin/main [ahead 1]`, `## No commits yet on main` (repositório novo), `## HEAD (no branch)` (HEAD solto)
        const head = line.slice(3).split("...")[0]?.trim() ?? "";
        const fresh = /^(?:No commits yet on|Initial commit on) (.+)$/.exec(head);
        branch = fresh ? fresh[1]! : head === "HEAD (no branch)" ? "(HEAD solto)" : head || null;
      } else if (line.length >= 3) {
        const x = line[0] ?? " ";
        const y = line[1] ?? " ";
        const filePath = line.slice(3).trim();
        const staged = x !== " " && x !== "?";
        modifiedFiles.push({ path: filePath, status: `${x}${y}`.trim(), staged });
      }
    }
    return { available: true, branch, clean: modifiedFiles.length === 0, modifiedFiles };
  } catch {
    return { available: false, branch: null, clean: true, modifiedFiles: [] };
  }
}

export async function gitDiff(root: string, relPath: string = "", file?: string) {
  const targetDir = resolveSafePath(root, relPath);
  try {
    const args = ["diff"];
    if (file) args.push("--", file);
    const { stdout } = await execFileAsync("git", args, { cwd: targetDir, maxBuffer: 1024 * 1024 });
    return { available: true, diff: stdout };
  } catch {
    return { available: false, diff: "" };
  }
}

export async function gitLog(root: string, relPath: string = "", maxCount = 20) {
  const targetDir = resolveSafePath(root, relPath);
  try {
    const { stdout } = await execFileAsync("git", ["log", `-n${maxCount}`, "--oneline"], { cwd: targetDir });
    const lines = stdout.split("\n").filter((l) => l.trim().length > 0);
    const commits = lines.map((l) => {
      const spaceIdx = l.indexOf(" ");
      if (spaceIdx === -1) return { hash: l, message: "" };
      return { hash: l.slice(0, spaceIdx), message: l.slice(spaceIdx + 1) };
    });
    return { available: true, commits };
  } catch {
    return { available: false, commits: [] };
  }
}
