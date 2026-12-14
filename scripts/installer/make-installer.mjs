// Gera o instalador gráfico do Calixto AI (Calixto-AI-Installer-<versão>.exe) a partir da pasta já empacotada (dist/Calixto-win32-x64).
//
// Formato do .exe:  [stub nativo C#][payload.zip][sha256 do zip: 32 B][tamanho do zip: 8 B][CALIXTOSETUP1\0\0\0]
//   - o stub é compilado com o csc.exe do Windows (sem toolchain novo) e já leva ícone e versão (por isso NÃO se usa rcedit depois:
//     reescrever os recursos de um .exe com dados anexados poderia cortar o payload);
//   - o payload é o app inteiro + `manifest.json` (SHA-256 e tamanho de cada arquivo) + `Uninstall.exe` (o mesmo stub, sem payload);
//   - preparado para assinatura digital: assina-se o .exe pronto (o rodapé fica no fim do arquivo e a assinatura Authenticode vai numa
//     tabela própria do PE; até lá, o SHA-256 do arquivo publicado é a verificação de quem baixa).
import { createHash } from "node:crypto";
import { copyFileSync, createReadStream, existsSync, mkdirSync, openSync, closeSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, writeSync, readSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { buildStub } from "./build-stub.mjs";

const BSDTAR = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const MAGIC = Buffer.from("CALIXTOSETUP1\0\0\0", "ascii");
// arquivos do instalador antigo (IExpress) que não fazem parte do app
const EXCLUDE = new Set(["Install-Calixto.ps1", "Setup-Calixto-AI.cmd", "manifest.json"]);

function* walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (e.isFile()) yield p;
  }
}
const sha256File = (p) =>
  new Promise((res, rej) => {
    const h = createHash("sha256");
    createReadStream(p).on("data", (c) => h.update(c)).on("error", rej).on("end", () => res(h.digest("hex")));
  });

export async function makeGuiInstaller({ appDir, outFile, version, fileVersion }) {
  const stage = join(dirname(outFile), ".gui-installer-stage");
  rmSync(stage, { recursive: true, force: true });
  mkdirSync(stage, { recursive: true });

  console.log("GUI installer: compilando o executável nativo...");
  const stub = buildStub({ outFile: join(stage, "Setup.exe"), fileVersion, productVersion: version });

  // Uninstall.exe = o mesmo programa, sem payload; entra no app para ser registrado em "Aplicativos e recursos"
  const uninstall = join(appDir, "Uninstall.exe");
  copyFileSync(stub, uninstall);
  const manifestPath = join(appDir, "manifest.json");
  try {
    console.log("GUI installer: manifesto com SHA-256 de cada arquivo...");
    const files = [];
    let total = 0;
    for (const p of walk(appDir)) {
      const rel = relative(appDir, p).split(sep).join("/");
      if (EXCLUDE.has(rel)) continue;
      const size = statSync(p).size;
      files.push({ path: rel, size, sha256: await sha256File(p) });
      total += size;
    }
    files.sort((a, b) => a.path.localeCompare(b.path));
    writeFileSync(manifestPath, JSON.stringify({ version, totalBytes: total, files }));

    console.log("GUI installer: compactando o payload...");
    const payload = join(stage, "payload.zip");
    execFileSync(BSDTAR, ["-a", "-cf", payload, "--exclude", "Install-Calixto.ps1", "--exclude", "Setup-Calixto-AI.cmd", "-C", appDir, "."], { stdio: "inherit" });
    const payloadSha = Buffer.from(await sha256File(payload), "hex");
    const payloadLen = statSync(payload).size;

    console.log("GUI installer: montando o executável único...");
    rmSync(outFile, { force: true });
    copyFileSync(stub, outFile);
    const out = openSync(outFile, "a");
    try {
      const fd = openSync(payload, "r");
      try {
        const buf = Buffer.allocUnsafe(1 << 20);
        let n;
        while ((n = readSync(fd, buf, 0, buf.length, null)) > 0) writeSync(out, buf, 0, n);
      } finally {
        closeSync(fd);
      }
      const len = Buffer.alloc(8);
      len.writeBigInt64LE(BigInt(payloadLen));
      writeSync(out, Buffer.concat([payloadSha, len, MAGIC]));
    } finally {
      closeSync(out);
    }
    console.log(`GUI installer: ${outFile} (${(statSync(outFile).size / 1048576).toFixed(0)} MB, payload ${(payloadLen / 1048576).toFixed(0)} MB, ${files.length} arquivos)`);
  } finally {
    // a pasta empacotada volta ao que era (e não carrega o instalador para o ZIP de distribuição)
    rmSync(uninstall, { force: true });
    rmSync(manifestPath, { force: true });
    rmSync(stage, { recursive: true, force: true });
  }
  return outFile;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const appDir = join(ROOT, "dist", "Calixto-win32-x64");
  if (!existsSync(appDir)) throw new Error("rode `pnpm package:win` antes");
  const info = JSON.parse(readFileSync(join(appDir, "resources", "app", "BUILD-INFO.json"), "utf8"));
  await makeGuiInstaller({ appDir, outFile: join(ROOT, "dist", `Calixto-AI-Installer-${info.baseVersion}.exe`), version: info.version, fileVersion: info.fileVersion });
}
