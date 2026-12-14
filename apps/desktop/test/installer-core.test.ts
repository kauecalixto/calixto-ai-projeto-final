import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { appRunningIn, checkTarget, classify, installFiles, installedVersion, readManifest, type Manifest, type Progress } from "../src/installer/core.ts";

/**
 * Núcleo do instalador, com falhas de verdade do sistema de arquivos (nada é simulado, exceto o espaço em disco, que não dá
 * para esgotar numa máquina de desenvolvimento: aí a função de medição é injetada).
 */
const WIN = process.platform === "win32";
let root = "";
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "calixto-core-"));
});
afterEach(() => {
  try {
    if (WIN) execFileSync("icacls", [root, "/remove:d", process.env["USERNAME"] ?? "", "/t", "/c", "/q"], { stdio: "ignore" });
  } catch {
    // sem ACL negada
  }
  rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
});

const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

/** Monta um "payload" como o do Setup.exe: arquivos + manifest.json com o SHA-256 de cada um. */
function makePayload(files: Record<string, string>, version = "9.9.9-test"): { dir: string; manifest: Manifest } {
  const dir = join(root, "payload");
  mkdirSync(dir, { recursive: true });
  const list = [];
  let total = 0;
  for (const [path, content] of Object.entries(files)) {
    const full = join(dir, ...path.split("/"));
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, content);
    list.push({ path, size: Buffer.byteLength(content), sha256: sha(content) });
    total += Buffer.byteLength(content);
  }
  const manifest: Manifest = { version, totalBytes: total, files: list };
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest));
  return { dir, manifest };
}
const APP = { "Calixto.exe": "NOVO-EXE", "resources/app/BUILD-INFO.json": JSON.stringify({ version: "9.9.9-test" }), "resources/app/a.js": "console.log(1)", "locales/pt.pak": "x".repeat(5000) };
const leftovers = (dest: string) => [`${dest}.new`, `${dest}.old`].filter((p) => existsSync(p));

describe("instalação transacional (cópia conferida e troca com reversão)", () => {
  it("instalação limpa: tudo copiado com o SHA-256 certo, progresso até o fim e nada de .new/.old sobrando", async () => {
    const { dir, manifest } = makePayload(APP);
    const dest = join(root, "Programs", "Calixto AI");
    const seen: Progress[] = [];
    const r = await installFiles({ payloadDir: dir, manifest, dest, onProgress: (p) => seen.push(p) });
    expect(r.updated).toBe(false);
    for (const f of manifest.files) expect(sha(readFileSync(join(dest, ...f.path.split("/"))))).toBe(f.sha256);
    expect(existsSync(join(dest, "manifest.json"))).toBe(false); // o manifesto não é parte do app instalado
    expect(leftovers(dest)).toEqual([]);
    const copy = seen.filter((p) => p.stage === "copy");
    expect(copy.at(-1)!.doneBytes).toBe(manifest.totalBytes); // a barra chega a 100% de verdade
    expect(copy.map((p) => p.doneBytes)).toEqual([...copy.map((p) => p.doneBytes)].sort((a, b) => a - b)); // e só avança
    expect(installedVersion(dest)).toBe("9.9.9-test");
  });

  it("atualização: troca a versão, remove arquivos que a nova não tem mais e não deixa .old", async () => {
    const dest = join(root, "Calixto AI");
    mkdirSync(join(dest, "resources", "app"), { recursive: true });
    writeFileSync(join(dest, "Calixto.exe"), "VELHO-EXE");
    writeFileSync(join(dest, "arquivo-que-sumiu.dll"), "velho");
    writeFileSync(join(dest, "resources", "app", "BUILD-INFO.json"), JSON.stringify({ version: "1.0.0" }));
    expect(installedVersion(dest)).toBe("1.0.0");
    const { dir, manifest } = makePayload(APP);
    const r = await installFiles({ payloadDir: dir, manifest, dest });
    expect(r.updated).toBe(true);
    expect(readFileSync(join(dest, "Calixto.exe"), "utf8")).toBe("NOVO-EXE");
    expect(existsSync(join(dest, "arquivo-que-sumiu.dll"))).toBe(false);
    expect(installedVersion(dest)).toBe("9.9.9-test");
    expect(leftovers(dest)).toEqual([]);
  });

  it("arquivo ADULTERADO no instalador: recusa (INTEGRITY), a versão instalada fica intacta e o preparo é apagado", async () => {
    const dest = join(root, "Calixto AI");
    mkdirSync(dest, { recursive: true });
    writeFileSync(join(dest, "Calixto.exe"), "VELHO-EXE");
    const { dir, manifest } = makePayload(APP);
    writeFileSync(join(dir, "resources", "app", "a.js"), "console.log('malicioso')"); // mexeram depois do manifesto
    await expect(installFiles({ payloadDir: dir, manifest, dest })).rejects.toMatchObject({ code: "INTEGRITY" });
    expect(readFileSync(join(dest, "Calixto.exe"), "utf8")).toBe("VELHO-EXE");
    expect(leftovers(dest)).toEqual([]);
  });

  it("arquivo TRUNCADO no instalador: INTEGRITY (o tamanho também é conferido)", async () => {
    const { dir, manifest } = makePayload(APP);
    writeFileSync(join(dir, "locales", "pt.pak"), "x".repeat(10)); // cortado
    await expect(installFiles({ payloadDir: dir, manifest, dest: join(root, "d") })).rejects.toMatchObject({ code: "INTEGRITY" });
    expect(existsSync(join(root, "d"))).toBe(false);
    expect(leftovers(join(root, "d"))).toEqual([]);
  });

  it("arquivo que falta no instalador: falha com código claro e nada fica pela metade", async () => {
    const { dir, manifest } = makePayload(APP);
    rmSync(join(dir, "resources", "app", "a.js"));
    await expect(installFiles({ payloadDir: dir, manifest, dest: join(root, "d") })).rejects.toMatchObject({ code: "EXTRACT_FAILED" });
    expect(existsSync(join(root, "d"))).toBe(false);
    expect(leftovers(join(root, "d"))).toEqual([]);
  });

  it.skipIf(!WIN)("Calixto ABERTO (executável de verdade em uso): detecta, recusa trocar, restaura e não perde a versão instalada", { timeout: 60_000 }, async () => {
    const dest = join(root, "Calixto AI");
    mkdirSync(dest, { recursive: true });
    // um programa de verdade rodando como "Calixto.exe": o Windows trava o arquivo e a pasta enquanto ele roda
    copyFileSync(process.execPath, join(dest, "Calixto.exe"));
    const child: ChildProcess = spawn(join(dest, "Calixto.exe"), ["-e", "setTimeout(()=>{}, 60000)"], { stdio: "ignore" });
    try {
      const end = Date.now() + 10_000;
      while (!appRunningIn(dest) && Date.now() < end) await new Promise((r) => setTimeout(r, 100));
      expect(appRunningIn(dest)).toBe(true);
      const { dir, manifest } = makePayload(APP);
      await expect(installFiles({ payloadDir: dir, manifest, dest })).rejects.toMatchObject({ code: "APP_RUNNING" });
      expect(existsSync(join(dest, "Calixto.exe"))).toBe(true); // a instalação anterior continua no lugar
      expect(leftovers(dest)).toEqual([]);
    } finally {
      child.kill();
      await new Promise((r) => child.once("exit", r));
    }
    expect(appRunningIn(dest)).toBe(false); // fechado: o instalador volta a poder trocar
    const { dir, manifest } = makePayload(APP);
    await expect(installFiles({ payloadDir: dir, manifest, dest })).resolves.toMatchObject({ updated: true });
  });

  it.skipIf(!WIN)("outro programa usando a pasta (diretório de trabalho dentro dela): FILES_IN_USE, versão anterior restaurada", { timeout: 60_000 }, async () => {
    const dest = join(root, "Calixto AI");
    mkdirSync(dest, { recursive: true });
    writeFileSync(join(dest, "Calixto.exe"), "VELHO-EXE"); // arquivo comum: o app NÃO está aberto
    const child: ChildProcess = spawn(process.execPath, ["-e", "setTimeout(()=>{}, 60000)"], { cwd: dest, stdio: "ignore" });
    try {
      await new Promise((r) => setTimeout(r, 800));
      expect(appRunningIn(dest)).toBe(false);
      const { dir, manifest } = makePayload(APP);
      await expect(installFiles({ payloadDir: dir, manifest, dest })).rejects.toMatchObject({ code: "FILES_IN_USE" });
      expect(readFileSync(join(dest, "Calixto.exe"), "utf8")).toBe("VELHO-EXE");
      expect(leftovers(dest)).toEqual([]);
    } finally {
      child.kill();
      await new Promise((r) => child.once("exit", r));
    }
  });

  it("instalação interrompida (a pasta sumiu e só há .old): recupera a anterior e segue", async () => {
    const dest = join(root, "Calixto AI");
    mkdirSync(`${dest}.old`, { recursive: true });
    writeFileSync(join(`${dest}.old`, "Calixto.exe"), "ANTERIOR");
    const { dir, manifest } = makePayload(APP);
    const r = await installFiles({ payloadDir: dir, manifest, dest });
    expect(r.updated).toBe(true); // havia uma instalação (recuperada do .old)
    expect(readFileSync(join(dest, "Calixto.exe"), "utf8")).toBe("NOVO-EXE");
    expect(leftovers(dest)).toEqual([]);
  });

  it("manifesto com caminho que escapa da pasta de destino é recusado", () => {
    const dir = join(root, "p");
    mkdirSync(dir, { recursive: true });
    for (const bad of ["../fora.txt", "/abs.txt", "C:/Windows/x.dll", "a/../../b"]) {
      writeFileSync(join(dir, "manifest.json"), JSON.stringify({ version: "1", totalBytes: 1, files: [{ path: bad, size: 1, sha256: "0" }] }));
      expect(() => readManifest(dir), bad).toThrow(/INTEGRITY/);
    }
  });
});

describe("verificação da pasta de destino", () => {
  it("pasta nova: ok, com espaço medido e sem versão anterior", () => {
    const c = checkTarget(join(root, "Programs", "Calixto AI"), 1000);
    expect(c).toMatchObject({ ok: true, existingVersion: null });
    expect(c.freeBytes).toBeGreaterThan(1000);
    expect(existsSync(join(root, "Programs"))).toBe(false); // verificar não cria pasta nenhuma
  });

  it("sem espaço: NO_SPACE (já contando a cópia ao lado da versão antiga + folga)", () => {
    const c = checkTarget(join(root, "x"), 1000, { statfs: () => ({ bavail: 1, bsize: 1200 }) }); // 1200 B livres, precisa de 1300
    expect(c).toMatchObject({ ok: false, code: "NO_SPACE" });
    expect(checkTarget(join(root, "y"), 1000, { statfs: () => ({ bavail: 1, bsize: 1300 }) }).ok).toBe(true);
  });

  it.skipIf(!WIN)("sem permissão de escrita (ACL negada de verdade): NO_PERMISSION", () => {
    const locked = join(root, "trancada");
    mkdirSync(locked);
    execFileSync("icacls", [locked, "/deny", `${process.env["USERNAME"]}:(OI)(CI)(W,WD,AD)`, "/q"], { stdio: "ignore" });
    const c = checkTarget(join(locked, "Calixto AI"), 1000);
    expect(c).toMatchObject({ ok: false, code: "NO_PERMISSION" });
  });

  it("pasta com outras coisas que não são do Calixto: NOT_EMPTY (nunca atropela)", () => {
    const d = join(root, "meus-documentos");
    mkdirSync(d);
    writeFileSync(join(d, "tese.docx"), "importante");
    expect(checkTarget(d, 1000)).toMatchObject({ ok: false, code: "NOT_EMPTY" });
    expect(readFileSync(join(d, "tese.docx"), "utf8")).toBe("importante");
  });

  it("uma instalação anterior do Calixto na pasta é reconhecida como atualização", () => {
    const d = join(root, "Calixto AI");
    mkdirSync(join(d, "resources", "app"), { recursive: true });
    writeFileSync(join(d, "Calixto.exe"), "x");
    writeFileSync(join(d, "resources", "app", "BUILD-INFO.json"), JSON.stringify({ version: "0.1.0-dev.1" }));
    writeFileSync(join(d, "outro.dll"), "x");
    expect(checkTarget(d, 1000)).toMatchObject({ ok: true, existingVersion: "0.1.0-dev.1" });
  });

  it("caminhos inválidos: vazio, relativo, raiz da unidade e pasta do Windows", () => {
    for (const bad of ["", "   ", "relativo\\pasta", "C:\\", "C:/", process.env["SystemRoot"] ?? "C:\\Windows", join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "x")]) {
      expect(checkTarget(bad, 1000), JSON.stringify(bad)).toMatchObject({ ok: false, code: "BAD_TARGET" });
    }
  });

  it("classificação dos erros do sistema em códigos que o assistente explica", () => {
    expect(classify(Object.assign(new Error("x"), { code: "ENOSPC" })).code).toBe("NO_SPACE");
    expect(classify(Object.assign(new Error("x"), { code: "EACCES" })).code).toBe("NO_PERMISSION");
    expect(classify(Object.assign(new Error("x"), { code: "EBUSY" })).code).toBe("FILES_IN_USE");
    expect(classify(Object.assign(new Error("x"), { code: "EPERM" })).code).toBe("FILES_IN_USE");
    expect(classify(new Error("qualquer outra")).code).toBe("EXTRACT_FAILED");
  });
});

// o listador evita "readdirSync não usado" e documenta o que sobra numa pasta depois do teste
void readdirSync;
