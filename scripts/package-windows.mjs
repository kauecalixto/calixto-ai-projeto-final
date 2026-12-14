import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { dirname, extname, join, resolve } from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { brandExe } from "./brand-exe.mjs";
import { makeSetupExe } from "./make-setup-exe.mjs";
import { makeGuiInstaller } from "./installer/make-installer.mjs";
import { stageApp } from "./stage-app.mjs";
import { buildInfo } from "./build-info.mjs";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const INFO = buildInfo(ROOT);
const ELECTRON_DIST = join(ROOT, "apps/desktop/node_modules/electron/dist");
const OUT_DIR = join(ROOT, "dist");
const APP_DIR = join(OUT_DIR, "Calixto-win32-x64");
const targetExe = join(APP_DIR, "Calixto.exe");
const RESOURCES_APP = join(APP_DIR, "resources/app");

console.log("=== Calixto AI - Windows Packaging ===");
console.log(`Versão: ${INFO.version}  |  build ${INFO.buildId} (arquivo ${INFO.fileVersion}, commit ${INFO.commit}${INFO.dirty ? ", COM alterações sem commit" : ""}, canal ${INFO.channel})`);
console.log(`Root: ${ROOT}`);
console.log(`Source Electron: ${ELECTRON_DIST}`);
console.log(`Output Directory: ${APP_DIR}`);

if (!existsSync(ELECTRON_DIST)) {
  throw new Error(`Electron distribution not found at ${ELECTRON_DIST}`);
}

// 1. Limpar processos residuais e saída anterior
// Só encerra o que roda de dentro da pasta de saída (os arquivos que vamos apagar): o app INSTALADO do usuário, que está em
// outra pasta, nunca é fechado por um empacotamento (ele só fecha quando o instalador roda).
try {
  execSync(`powershell.exe -NoProfile -Command "Get-Process -Name 'Calixto','electron' -ErrorAction SilentlyContinue | Where-Object { $_.Path -like '${OUT_DIR}*' } | Stop-Process -Force -ErrorAction SilentlyContinue"`, { stdio: "ignore" });
} catch {}

if (existsSync(OUT_DIR)) {
  console.log("Cleaning output directory...");
  try {
    rmSync(OUT_DIR, { recursive: true, force: true });
  } catch (err) {
    console.log("Partial directory clean (some files locked); updating in-place...");
  }
}
mkdirSync(OUT_DIR, { recursive: true });
mkdirSync(APP_DIR, { recursive: true });

// O ícone (apps/desktop/assets) é gerado por script; garante que está atualizado antes de empacotar.
execSync(`node "${join(ROOT, "scripts/make-icon.mjs")}"`, { stdio: "inherit" });

// 2. Copiar binários e todas as runtime DLLs do runtime
console.log("Copying runtime binaries and DLLs...");
// Avisos de licença de terceiros são obrigatórios, mas não precisam ficar ao lado do executável: vão para licenses/.
const THIRD_PARTY_NOTICES = new Set(["LICENSE", "LICENSES.chromium.html"]);
const LICENSES_DIR = join(APP_DIR, "licenses");
const electronEntries = readdirSync(ELECTRON_DIST);
for (const entry of electronEntries) {
  const srcPath = join(ELECTRON_DIST, entry);
  const stat = statSync(srcPath);

  if (entry === "electron.exe") {
    console.log("Copying runtime executable -> Calixto.exe");
    copyFileSync(srcPath, targetExe);
  } else if (entry === "version") {
    // arquivo informativo do runtime (não é lido em execução): fica de fora
    continue;
  } else if (THIRD_PARTY_NOTICES.has(entry)) {
    mkdirSync(LICENSES_DIR, { recursive: true });
    copyFileSync(srcPath, join(LICENSES_DIR, entry === "LICENSE" ? "third-party-runtime-LICENSE.txt" : entry));
  } else if (entry === "resources") {
    // Copiar conteúdo de resources exceto default_app.asar
    const resDir = join(APP_DIR, "resources");
    mkdirSync(resDir, { recursive: true });
    for (const sub of readdirSync(srcPath)) {
      if (sub === "default_app.asar") continue;
      const subSrc = join(srcPath, sub);
      const subDest = join(resDir, sub);
      cpSync(subSrc, subDest, { recursive: true, force: true });
    }
  } else if (stat.isDirectory()) {
    console.log(`Copying directory: ${entry}`);
    cpSync(srcPath, join(APP_DIR, entry), { recursive: true, force: true });
  } else {
    // DLLs e arquivos de dados (ffmpeg.dll, d3dcompiler_47.dll, icudtl.dat, vulkan-1.dll, etc.)
    copyFileSync(srcPath, join(APP_DIR, entry));
  }
}

// 3. Validação das DLLs essenciais do Electron
const criticalFiles = [
  "Calixto.exe",
  "ffmpeg.dll",
  "d3dcompiler_47.dll",
  "dxcompiler.dll",
  "dxil.dll",
  "vulkan-1.dll",
  "vk_swiftshader.dll",
  "icudtl.dat",
  "snapshot_blob.bin",
  "v8_context_snapshot.bin"
];

for (const file of criticalFiles) {
  const filePath = join(APP_DIR, file);
  if (!existsSync(filePath)) {
    throw new Error(`CRITICAL ERROR: Missing essential runtime file ${file} in ${APP_DIR}`);
  }
}
console.log("All essential runtime DLLs and binaries verified.");

// 3b. Identidade própria no .exe (ícone, nome, empresa e descrição vistos no Windows)
await brandExe(targetExe, INFO.fileVersion, { productVersion: INFO.version, comments: `${INFO.channel} build ${INFO.commit}` });
console.log("Executable branded as Calixto AI (icon + version info).");

// 4. Remover default_app.asar residual se houver
const defaultAsar = join(APP_DIR, "resources/default_app.asar");
if (existsSync(defaultAsar)) {
  rmSync(defaultAsar, { force: true });
  console.log("Removed default_app.asar");
}

// 5 e 6. Estruturar resources/app (pacotes, dependências e TypeScript transpilado)
stageApp({ root: ROOT, resourcesApp: RESOURCES_APP, info: INFO });

// 7. Criar script Instalador Windows (Setup-Calixto-AI.cmd e Install-Calixto.ps1)
console.log("Generating Windows Installer scripts...");

const ps1Installer = `# Calixto AI - Windows Installer
param([switch]$FromSetup)
$ErrorActionPreference = "Stop"

# Variaveis opcionais (testes e instalacao personalizada). Sem elas tudo funciona como sempre: pasta padrao, atalhos reais e fechamento do app.
#   CALIXTO_INSTALL_DIR   instala nesta pasta (nao mexe na versao anterior OpenCanvas nem fecha apps de outras pastas)
#   CALIXTO_SHORTCUT_DIR  grava os atalhos nesta pasta em vez do Desktop e do Menu Iniciar
#   CALIXTO_NO_LAUNCH     nao abre o app no fim
$customDir = [bool]$env:CALIXTO_INSTALL_DIR
$installDir = if ($customDir) { $env:CALIXTO_INSTALL_DIR } else { Join-Path $env:LOCALAPPDATA "Programs\\Calixto AI" }
$sourceDir = $PSScriptRoot
$payload = Join-Path $PSScriptRoot "payload.zip"

Write-Host "=========================================" -ForegroundColor Cyan
Write-Host "  Instalador do Calixto AI para Windows" -ForegroundColor Cyan
Write-Host "=========================================" -ForegroundColor Cyan
Write-Host "Destino da instalacao: $installDir"

if ($customDir) {
    # pasta personalizada: so fecha o que roda DE DENTRO dela
    Get-Process -Name "Calixto" -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$installDir\\*" } | Stop-Process -Force -ErrorAction SilentlyContinue
} else {
    Get-Process -Name "Calixto" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
}

# Versao anterior (OpenCanvas AI): fecha, remove o programa e os atalhos. Os DADOS ficam onde estao (o Calixto AI os copia na primeira abertura).
if (-not $customDir) { Get-Process -Name "OpenCanvas" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue }
Start-Sleep -Milliseconds 500
$legacyDir = Join-Path $env:LOCALAPPDATA "Programs\\OpenCanvas AI"
if ((-not $customDir) -and (Test-Path $legacyDir)) {
    Write-Host "Removendo a versao anterior (OpenCanvas AI)..." -ForegroundColor Yellow
    Remove-Item -Path $legacyDir -Recurse -Force -ErrorAction SilentlyContinue
}
$legacyDesktop = [System.Environment]::GetFolderPath([System.Environment+SpecialFolder]::Desktop)
$legacyPrograms = [System.Environment]::GetFolderPath([System.Environment+SpecialFolder]::Programs)
foreach ($legacyLink in @((Join-Path $legacyDesktop "OpenCanvas AI.lnk"), (Join-Path $legacyPrograms "OpenCanvas AI.lnk"))) {
    if ((-not $customDir) -and (Test-Path $legacyLink)) { Remove-Item -Path $legacyLink -Force -ErrorAction SilentlyContinue }
}

if (Test-Path $installDir) {
    Write-Host "Atualizando instalacao existente..." -ForegroundColor Yellow
    Remove-Item -Path $installDir -Recurse -Force -ErrorAction SilentlyContinue
}

New-Item -ItemType Directory -Path $installDir -Force | Out-Null
if (Test-Path $payload) {
    # Instalador unico (Calixto-AI-Setup.exe): os arquivos do app vem num zip ao lado deste script
    Write-Host "Copiando os arquivos do app..."
    & (Join-Path $env:SystemRoot "System32\\tar.exe") -xf $payload -C $installDir
    if ($LASTEXITCODE -ne 0) { throw "Falha ao extrair os arquivos do app (tar.exe codigo $LASTEXITCODE)" }
} else {
    Copy-Item -Path "$sourceDir\\*" -Destination $installDir -Recurse -Force -Exclude "Install-Calixto.ps1","Setup-Calixto-AI.cmd"
}

# Os atalhos apontam direto para o arquivo de icone do Calixto (nao dependem do cache de icones do Windows)
$iconPath = Join-Path $installDir "resources\\app\\apps\\desktop\\assets\\icon.ico"
if (-not (Test-Path $iconPath)) { $iconPath = Join-Path $installDir "Calixto.exe" }

# Criar atalho no Desktop
$wsh = New-Object -ComObject WScript.Shell
$desktop = if ($env:CALIXTO_SHORTCUT_DIR) { Join-Path $env:CALIXTO_SHORTCUT_DIR "Desktop" } else { [System.Environment]::GetFolderPath([System.Environment+SpecialFolder]::Desktop) }
New-Item -ItemType Directory -Path $desktop -Force | Out-Null
$shortcutPath = Join-Path $desktop "Calixto AI.lnk"
$shortcut = $wsh.CreateShortcut($shortcutPath)
$shortcut.TargetPath = Join-Path $installDir "Calixto.exe"
$shortcut.WorkingDirectory = $installDir
$shortcut.Description = "Calixto AI - Plataforma de Agentes em Canvas"
$shortcut.IconLocation = $iconPath
$shortcut.Save()

# Criar atalho no Menu Iniciar
$startMenu = if ($env:CALIXTO_SHORTCUT_DIR) { Join-Path $env:CALIXTO_SHORTCUT_DIR "StartMenu" } else { [System.Environment]::GetFolderPath([System.Environment+SpecialFolder]::Programs) }
New-Item -ItemType Directory -Path $startMenu -Force | Out-Null
$startShortcutPath = Join-Path $startMenu "Calixto AI.lnk"
$startShortcut = $wsh.CreateShortcut($startShortcutPath)
$startShortcut.TargetPath = Join-Path $installDir "Calixto.exe"
$startShortcut.WorkingDirectory = $installDir
$startShortcut.Description = "Calixto AI - Plataforma de Agentes em Canvas"
$startShortcut.IconLocation = $iconPath
$startShortcut.Save()

# Pede ao Windows para reler os icones (cache do Explorer)
try {
    Add-Type -Namespace OC -Name Shell -MemberDefinition '[System.Runtime.InteropServices.DllImport("shell32.dll")] public static extern void SHChangeNotify(int e, uint f, System.IntPtr a, System.IntPtr b);'
    [OC.Shell]::SHChangeNotify(0x08000000, 0, [System.IntPtr]::Zero, [System.IntPtr]::Zero)
} catch {}

Write-Host ""
$buildInfoFile = Join-Path $installDir "resources\\app\\BUILD-INFO.json"
if (Test-Path $buildInfoFile) { Write-Host ("Versao instalada: " + (Get-Content $buildInfoFile -Raw | ConvertFrom-Json).version) -ForegroundColor Green }
Write-Host "[SUCESSO] Calixto AI instalado com sucesso!" -ForegroundColor Green
Write-Host "Atalhos criados na Area de Trabalho e no Menu Iniciar." -ForegroundColor Green
Write-Host "Executavel: $(Join-Path $installDir 'Calixto.exe')" -ForegroundColor Green
Write-Host ""
if ($FromSetup -and -not $env:CALIXTO_NO_LAUNCH) {
    Start-Process -FilePath (Join-Path $installDir "Calixto.exe") -WorkingDirectory $installDir
    Start-Sleep -Seconds 2
}
`;

writeFileSync(join(APP_DIR, "Install-Calixto.ps1"), ps1Installer, "utf8");

const cmdSetup = `@echo off
title Instalador Calixto AI
echo ========================================================
echo         Instalando Calixto AI para Windows
echo ========================================================
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Install-Calixto.ps1"
if %ERRORLEVEL% EQU 0 (
    echo.
    echo Instalacao concluida com sucesso!
    echo Para iniciar agora, execute: "%LOCALAPPDATA%\\Programs\\Calixto AI\\Calixto.exe"
    pause
) else (
    echo [ERRO] Falha durante a instalacao. Codigo: %ERRORLEVEL%
    pause
)
`;
writeFileSync(join(APP_DIR, "Setup-Calixto-AI.cmd"), cmdSetup, "utf8");

// 8. Gerar pacote compactado ZIP da distribuição
console.log("Creating distribution archive using tar.exe...");
const archivePath = join(OUT_DIR, `Calixto-AI-v${INFO.version}-win32-x64.zip`);
try {
  execSync(`tar.exe -a -cf "${archivePath}" -C "${APP_DIR}" .`, { stdio: "inherit" });
  console.log(`Created archive: ${archivePath}`);
} catch (err) {
  console.warn("Could not create zip archive automatically:", err.message);
}

// 9. Instalador único: um só Calixto-AI-Setup.exe (autoextraível) que faz o que o Install-Calixto.ps1 faz
const setupExe = await makeSetupExe({
  appDir: APP_DIR,
  outFile: join(OUT_DIR, "Calixto-AI-Setup.exe"),
  version: INFO.version,
  fileVersion: INFO.fileVersion,
  comments: `${INFO.channel} build ${INFO.commit}`,
});
// cópia com a versão no nome, para nunca confundir dois instaladores
const setupExeVersioned = join(OUT_DIR, `Calixto-AI-Setup-${INFO.version}.exe`);
copyFileSync(setupExe, setupExeVersioned);

// 10. Instalador gráfico (assistente com telas, desinstalador e registro no Windows). Sai AO LADO do instalador acima, que continua
// sendo gerado até o novo ser validado: o antigo nunca é substituído antes disso.
const guiInstaller = await makeGuiInstaller({
  appDir: APP_DIR,
  // nome pela versão base (0.1.0); a versão completa (com data e commit) fica dentro do arquivo (Propriedades e BUILD-INFO.json)
  outFile: join(OUT_DIR, `Calixto-AI-Installer-${INFO.baseVersion}.exe`),
  version: INFO.version,
  fileVersion: INFO.fileVersion,
});

console.log("=== Packaging complete ===");
console.log(`Single-file installer: ${setupExe}`);
console.log(`Versioned installer:   ${setupExeVersioned}`);
console.log(`Graphical installer:   ${guiInstaller}`);
console.log(`Build: ${JSON.stringify(INFO)}`);
console.log(`Executable Path: ${targetExe}`);
console.log(`Installer Script: ${join(APP_DIR, "Setup-Calixto-AI.cmd")}`);
console.log(`Distribution Archive: ${archivePath}`);
