import { chmodSync, existsSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

/**
 * macOS (e Linux): o `node-pty` abre cada terminal por um programinha auxiliar, o `spawn-helper`. Dependendo de como o pacote
 * foi extraído (pnpm, zip, cópia entre sistemas de arquivos) ele chega SEM permissão de execução, e todo terminal falha com
 * "posix_spawnp failed". Garante a permissão antes do primeiro terminal. Devolve os arquivos que precisou corrigir.
 */
export function ensureSpawnHelperExecutable(
  packageDir: string = dirname(createRequire(import.meta.url).resolve("node-pty/package.json")),
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): string[] {
  if (platform === "win32") return [];
  const fixed: string[] = [];
  for (const path of [
    join(packageDir, "prebuilds", `${platform}-${arch}`, "spawn-helper"),
    join(packageDir, "build", "Release", "spawn-helper"),
    join(packageDir, "build", "Debug", "spawn-helper"),
  ]) {
    if (!existsSync(path) || (statSync(path).mode & 0o111) === 0o111) continue;
    chmodSync(path, 0o755);
    fixed.push(path);
  }
  return fixed;
}
