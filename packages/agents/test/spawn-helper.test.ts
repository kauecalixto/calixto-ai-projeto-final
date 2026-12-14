import { chmodSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ensureSpawnHelperExecutable } from "../src/pty/spawn-helper.ts";

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});
function fakePtyPackage(mode: number): { dir: string; helper: string } {
  const dir = mkdtempSync(join(tmpdir(), "calixto-pty-"));
  dirs.push(dir);
  const prebuild = join(dir, "prebuilds", "darwin-arm64");
  mkdirSync(prebuild, { recursive: true });
  const helper = join(prebuild, "spawn-helper");
  writeFileSync(helper, "#!/bin/sh\n");
  chmodSync(helper, mode);
  return { dir, helper };
}

// No Windows o modo dos arquivos não existe; estes casos valem em macOS e Linux.
describe.skipIf(process.platform === "win32")("spawn-helper do node-pty precisa ser executável", () => {
  it("conserta um helper sem permissão de execução (a causa de 'posix_spawnp failed')", () => {
    const { dir, helper } = fakePtyPackage(0o644);
    expect(ensureSpawnHelperExecutable(dir, "darwin", "arm64")).toEqual([helper]);
    expect(statSync(helper).mode & 0o111).toBe(0o111);
  });

  it("não mexe num helper que já é executável", () => {
    const { dir, helper } = fakePtyPackage(0o755);
    expect(ensureSpawnHelperExecutable(dir, "darwin", "arm64")).toEqual([]);
    expect(statSync(helper).mode & 0o777).toBe(0o755);
  });

  it("outra arquitetura ou pasta sem helper: não faz nada e não lança erro", () => {
    const { dir, helper } = fakePtyPackage(0o644);
    expect(ensureSpawnHelperExecutable(dir, "darwin", "x64")).toEqual([]);
    expect(statSync(helper).mode & 0o111).toBe(0);
  });
});

describe("no Windows não há o que consertar", () => {
  it("devolve lista vazia", () => {
    expect(ensureSpawnHelperExecutable("C:\qualquer", "win32", "x64")).toEqual([]);
  });
});
