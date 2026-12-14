// Gera UM arquivo instalador (Calixto-AI-Setup.exe) a partir da pasta já empacotada.
// Usa o IExpress, que já vem no Windows (nenhuma dependência): ele embute `payload.zip` (os arquivos do app) e o
// `Install-Calixto.ps1` num .exe autoextraível e, ao abrir, roda o instalador. O IExpress não guarda subpastas, por isso
// o app vai dentro de um zip e o script o extrai com o tar.exe do Windows.
// Uso: node scripts/make-setup-exe.mjs   (reaproveita dist/Calixto-win32-x64; o empacotamento também chama makeSetupExe())
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { brandExe } from "./brand-exe.mjs";

// O tar do Windows (bsdtar) é o que sabe zip; o do Git Bash, que pode vir antes no PATH, não sabe.
const BSDTAR = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export async function makeSetupExe({ appDir, outFile, version = "0.1.0", fileVersion = version, comments = "", installer = join(appDir, "Install-Calixto.ps1") }) {
  if (!existsSync(installer)) throw new Error(`Script instalador não encontrado: ${installer}`);
  const stage = join(dirname(outFile), ".setup-stage");
  rmSync(stage, { recursive: true, force: true });
  mkdirSync(stage, { recursive: true });
  rmSync(outFile, { force: true });

  console.log("Zipping app files for the single-file installer...");
  execFileSync(BSDTAR, ["-a", "-cf", join(stage, "payload.zip"), "--exclude", "Install-Calixto.ps1", "--exclude", "Setup-Calixto-AI.cmd", "-C", appDir, "."], { stdio: "inherit" });
  copyFileSync(installer, join(stage, "Install-Calixto.ps1"));

  const sed = `[Version]
Class=IEXPRESS
SEDVersion=3
[Options]
PackagePurpose=InstallApp
ShowInstallProgressWindow=0
HideExtractAnimation=1
UseLongFileName=1
InsideCompressed=0
CAB_FixedSize=0
CAB_ResvCodeSigning=0
RebootMode=N
InstallPrompt=
DisplayLicense=
FinishMessage=
TargetName=${outFile}
FriendlyName=Instalador do Calixto AI
AppLaunched=powershell.exe -NoProfile -ExecutionPolicy Bypass -File Install-Calixto.ps1 -FromSetup
PostInstallCmd=<None>
AdminQuietInstCmd=
UserQuietInstCmd=
SourceFiles=SourceFiles
VersionInfo=VersionSection
[VersionSection]
FromAppFile=0
CompanyName=Calixto AI
FileDescription=Instalador do Calixto AI
FileVersion=${version}
InternalName=Calixto-AI-Setup
LegalCopyright=Calixto AI
OriginalFilename=Calixto-AI-Setup.exe
ProductName=Calixto AI
ProductVersion=${version}
[Strings]
FILE0="payload.zip"
FILE1="Install-Calixto.ps1"
[SourceFiles]
SourceFiles0=${stage}\\
[SourceFiles0]
%FILE0%=
%FILE1%=
`;
  const sedPath = join(stage, "setup.sed");
  writeFileSync(sedPath, sed, "ascii");

  console.log("Building Calixto-AI-Setup.exe with IExpress...");
  execFileSync("iexpress.exe", ["/N", "/Q", sedPath], { stdio: "inherit" });
  // o IExpress devolve antes de o arquivo existir por completo em alguns casos: espera aparecer
  const end = Date.now() + 120_000;
  while (!existsSync(outFile) && Date.now() < end) await new Promise((r) => setTimeout(r, 500));
  if (!existsSync(outFile)) throw new Error("O IExpress não gerou o instalador");
  rmSync(stage, { recursive: true, force: true });

  try {
    await brandExe(outFile, fileVersion, { productVersion: version, comments });
    // o IExpress guarda o conteúdo como recurso: confere que o arquivo continua do mesmo tamanho aproximado depois de trocar o ícone
  } catch (err) {
    console.warn("Não foi possível aplicar o ícone no instalador:", err.message);
  }
  console.log(`Instalador único: ${outFile} (${(statSync(outFile).size / 1048576).toFixed(0)} MB)`);
  return outFile;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const appDir = join(ROOT, "dist", "Calixto-win32-x64");
  await makeSetupExe({ appDir, outFile: join(ROOT, "dist", "Calixto-AI-Setup.exe") });
}
