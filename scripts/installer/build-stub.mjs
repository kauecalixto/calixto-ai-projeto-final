// Compila o executável nativo do instalador (SetupStub.cs) com o csc.exe do .NET Framework, que já vem no Windows.
// Nenhum toolchain novo: o csc existe em todo Windows 10/11. A máquina do usuário final não precisa de nada (o programa
// só usa o .NET Framework 4.x que o próprio Windows traz).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const CSC = join(process.env.SystemRoot ?? "C:\\Windows", "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
const ICON = join(ROOT, "apps", "desktop", "assets", "icon.ico");
const LOCALES = join(ROOT, "scripts", "installer", "locales");

/** Cada scripts/installer/locales/<código>.lang vira o recurso embutido "lang.<código>": acrescentar um idioma é só colocar o arquivo. */
export const stubLanguages = () => readdirSync(LOCALES).filter((f) => /^[a-z]{2,3}(-[A-Za-z0-9]+)?\.lang$/.test(f)).map((f) => f.slice(0, -5)).sort();

/** @returns {string} caminho do .exe compilado (sem payload) */
export function buildStub({ outFile, fileVersion = "0.1.0.0", productVersion = "0.1.0" }) {
  if (!existsSync(CSC)) throw new Error(`csc.exe não encontrado em ${CSC} (o .NET Framework 4 faz parte do Windows)`);
  mkdirSync(dirname(outFile), { recursive: true });
  const src = readFileSync(join(ROOT, "scripts", "installer", "SetupStub.cs"), "utf8")
    .replaceAll("@FILEVERSION@", fileVersion)
    .replaceAll("@PRODUCTVERSION@", productVersion);
  const tmpSrc = join(dirname(outFile), "SetupStub.generated.cs");
  writeFileSync(tmpSrc, src, "utf8");
  execFileSync(
    CSC,
    [
      "/nologo", "/target:winexe", "/optimize+", "/platform:x64", `/win32icon:${ICON}`, `/out:${outFile}`,
      "/r:System.dll", "/r:System.Core.dll", "/r:System.Drawing.dll", "/r:System.Windows.Forms.dll",
      "/r:System.IO.Compression.dll", "/r:System.IO.Compression.FileSystem.dll",
      ...stubLanguages().map((c) => `/resource:${join(LOCALES, `${c}.lang`)},lang.${c}`), tmpSrc,
    ],
    { stdio: "inherit" },
  );
  return outFile;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = process.argv[2] ?? join(ROOT, "dist", ".stub", "Setup.exe");
  console.log("stub:", buildStub({ outFile: resolve(out) }));
}
