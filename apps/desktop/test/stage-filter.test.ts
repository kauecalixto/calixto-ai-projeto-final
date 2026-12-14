import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * O que entra no pacote (scripts/stage-app.mjs usa este filtro). Prova, sem empacotar, que TODO arquivo que o aplicativo
 * carrega em execução passa pelo filtro: scripts e estilos do index.html, imports entre arquivos do renderer, imports do
 * processo principal e as fontes dos pacotes. Quando um arquivo novo é adicionado e esquecido, é aqui que aparece.
 */
const ROOT = resolve(import.meta.dirname, "../../..");
const DESKTOP = join(ROOT, "apps/desktop");
type Filter = (src: string) => boolean;
const load = async (): Promise<{ stageFilter(root: string): Filter }> =>
  (await import(pathToFileURL(join(ROOT, "scripts/stage-filters.mjs")).href)) as { stageFilter(root: string): Filter };

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    if (n === "node_modules" || n === ".git") continue;
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

/** Arquivos relativos que `file` importa (import estático e dinâmico), sem o "?query". */
function relativeImports(file: string): string[] {
  const src = readFileSync(file, "utf8");
  const found = new Set<string>();
  for (const m of src.matchAll(/(?:from\s+|import\s*\(\s*|require\(\s*)[`"'](\.{1,2}\/[^`"'?]+)/g)) found.add(m[1]!);
  for (const m of src.matchAll(/^import\s+[`"'](\.{1,2}\/[^`"'?]+)/gm)) found.add(m[1]!);
  // Import dinâmico com `${...}` (idiomas do instalador) não é um arquivo: os arquivos reais são checados no teste dos idiomas.
  return [...found].filter((r) => !r.includes("${")).map((r) => resolve(dirname(file), r));
}

describe("empacotamento: o que o app carrega entra no pacote", () => {
  it("os idiomas do instalador (import dinâmico por código) existem e passam pelo filtro", async () => {
    const { stageFilter } = await load();
    const keep = stageFilter(DESKTOP);
    const dir = join(DESKTOP, "renderer/installer/locales");
    const files = readdirSync(dir).filter((f) => f.endsWith(".js"));
    expect(files.length).toBeGreaterThanOrEqual(8);
    for (const f of files) expect(keep(join(dir, f)), `${f} ficaria FORA do pacote`).toBe(true);
  });

  it("scripts e estilos do index.html existem e passam pelo filtro (inclui locales-messages.js e format.js)", async () => {
    const { stageFilter } = await load();
    const keep = stageFilter(DESKTOP);
    const html = readFileSync(join(DESKTOP, "renderer/index.html"), "utf8");
    const refs = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]!).concat([...html.matchAll(/<link[^>]+href="([^"]+\.css)"/g)].map((m) => m[1]!));
    expect(refs).toEqual(expect.arrayContaining(["locales.js", "locales-messages.js", "i18n.js", "app.js"]));
    for (const r of refs) {
      const p = join(DESKTOP, "renderer", r);
      expect(existsSync(p), `${r} não existe`).toBe(true);
      expect(keep(p), `${r} ficaria FORA do pacote`).toBe(true);
    }
  });

  it("todo import relativo do renderer (original-toggle.js, format.js, ansi.js...) existe e passa pelo filtro", async () => {
    const { stageFilter } = await load();
    const keep = stageFilter(DESKTOP);
    const files = walk(join(DESKTOP, "renderer")).filter((f) => f.endsWith(".js"));
    const imported = new Map<string, string>();
    for (const f of files) for (const target of relativeImports(f)) imported.set(target, f);
    const names = [...imported.keys()].map((p) => p.replace(/\\/g, "/").split("/").pop());
    expect(names).toEqual(expect.arrayContaining(["original-toggle.js", "format.js", "ansi.js"]));
    for (const [target, from] of imported) {
      expect(existsSync(target), `${from} importa ${target}, que não existe`).toBe(true);
      expect(keep(target), `${target} (importado por ${from}) ficaria FORA do pacote`).toBe(true);
    }
  });

  it("imports do processo principal (native-i18n.ts...) e fontes de todos os pacotes passam pelo filtro", async () => {
    const { stageFilter } = await load();
    const keepDesktop = stageFilter(DESKTOP);
    for (const f of walk(join(DESKTOP, "src"))) {
      for (const target of relativeImports(f)) {
        const real = [target, `${target}.ts`, `${target}.js`, `${target}.cjs`].find((c) => existsSync(c) && statSync(c).isFile());
        expect(real, `${f} importa ${target}`).toBeTruthy();
        expect(keepDesktop(real!), `${real} ficaria fora do pacote`).toBe(true);
      }
      expect(keepDesktop(f), `${f} ficaria fora do pacote`).toBe(true);
    }
    for (const pkg of ["agents", "core", "protocol", "language"]) {
      const root = join(ROOT, "packages", pkg);
      const keep = stageFilter(root);
      for (const f of walk(join(root, "src"))) expect(keep(f), `${f} ficaria fora do pacote`).toBe(true);
    }
    for (const f of walk(join(ROOT, "scripts/agent-tools"))) expect(existsSync(f)).toBe(true); // copiado sem filtro
  });

  it("testes, node_modules e configuração do vitest ficam de fora", async () => {
    const { stageFilter } = await load();
    const keep = stageFilter(DESKTOP);
    expect(keep(join(DESKTOP, "test"))).toBe(false);
    expect(keep(join(DESKTOP, "test/helpers.ts"))).toBe(false);
    expect(keep(join(DESKTOP, "renderer/format.test.js"))).toBe(false);
    expect(keep(join(DESKTOP, "node_modules/electron/index.js"))).toBe(false);
    expect(keep(join(DESKTOP, ".vitest/cache.json"))).toBe(false);
    expect(keep(join(DESKTOP, "vitest.config.ts"))).toBe(false);
  });

  it("uma pasta com 'test' no caminho do repositório ou no nome do arquivo NÃO tira nada do pacote", async () => {
    const { stageFilter } = await load();
    // antes, `!src.includes("test")` no caminho inteiro apagava o app inteiro de um clone em C:/work/test-calixto
    const base = join("/work", "test-calixto", "apps", "desktop");
    const keep = stageFilter(base);
    expect(keep(join(base, "renderer", "app.js"))).toBe(true);
    expect(keep(join(base, "renderer", "latest-catalog.js"))).toBe(true);
    expect(keep(join(base, "test", "a.test.ts"))).toBe(false);
  });
});
