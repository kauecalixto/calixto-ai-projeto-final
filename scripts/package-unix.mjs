// Empacota o Calixto AI para macOS (.app + .dmg) ou Linux (.tar.gz com instalador).
// Rode no próprio sistema de destino: o Electron e o node-pty baixados pelo `pnpm install` são os da máquina que roda este script.
//   macOS:  node scripts/package-unix.mjs   ->  dist/Calixto AI.app, dist/Calixto-AI-<versão>-mac-<arch>.dmg e .zip
//   Linux:  node scripts/package-unix.mjs   ->  dist/Calixto-linux-<arch>/ e dist/Calixto-AI-<versão>-linux-<arch>.tar.gz
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stageApp } from "./stage-app.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ELECTRON_DIST = join(ROOT, "apps/desktop/node_modules/electron/dist");
const OUT_DIR = join(ROOT, "dist");
const ICON_PNG = join(ROOT, "apps/desktop/assets/icon.png");
const VERSION = "0.1.0";
const NAME = "Calixto AI";
const BUNDLE_ID = "ai.calixto.app";
const ARCH = process.arch; // arm64 | x64

const run = (file, args, opts = {}) => execFileSync(file, args, { stdio: "inherit", ...opts });
// plutil recebe o valor como argumento separado: nomes com espaço e parênteses ("Calixto AI Helper (GPU)") passam sem aspas
const plist = (file, key, value) => run("plutil", ["-replace", key, "-string", value, file]);

if (!existsSync(ELECTRON_DIST)) throw new Error(`Electron não encontrado em ${ELECTRON_DIST}. Rode: pnpm install e node apps/desktop/node_modules/electron/install.js`);
mkdirSync(OUT_DIR, { recursive: true });
run("node", [join(ROOT, "scripts/make-icon.mjs")]);

if (process.platform === "darwin") await packageMac();
else if (process.platform === "linux") packageLinux();
else throw new Error("Este empacotador é para macOS e Linux. No Windows use: pnpm package:win");

async function packageMac() {
  const app = join(OUT_DIR, `${NAME}.app`);
  rmSync(app, { recursive: true, force: true });
  console.log("Copiando o runtime...");
  run("ditto", [join(ELECTRON_DIST, "Electron.app"), app]); // ditto preserva os links simbólicos dos frameworks

  const contents = join(app, "Contents");
  const frameworks = join(contents, "Frameworks");

  // Nenhum "Electron" visível: nome do executável, dos auxiliares e da identidade do app.
  renameSync(join(contents, "MacOS", "Electron"), join(contents, "MacOS", NAME));
  for (const entry of readdirSync(frameworks)) {
    const m = /^Electron Helper(.*)\.app$/.exec(entry);
    if (!m) continue;
    const newName = `${NAME} Helper${m[1]}`;
    const helper = join(frameworks, entry);
    renameSync(join(helper, "Contents", "MacOS", `Electron Helper${m[1]}`), join(helper, "Contents", "MacOS", newName));
    const info = join(helper, "Contents", "Info.plist");
    plist(info, "CFBundleExecutable", newName);
    plist(info, "CFBundleName", newName);
    plist(info, "CFBundleDisplayName", newName);
    plist(info, "CFBundleIdentifier", `${BUNDLE_ID}.helper${m[1] ? "." + m[1].replace(/[^A-Za-z]/g, "") : ""}`);
    renameSync(helper, join(frameworks, `${newName}.app`));
  }

  // Ícone .icns a partir do PNG de 256 px (sips e iconutil acompanham o macOS)
  const iconset = join(OUT_DIR, "calixto.iconset");
  rmSync(iconset, { recursive: true, force: true });
  mkdirSync(iconset);
  const sizes = [[16, "icon_16x16"], [32, "icon_16x16@2x"], [32, "icon_32x32"], [64, "icon_32x32@2x"], [128, "icon_128x128"], [256, "icon_128x128@2x"], [256, "icon_256x256"]];
  for (const [px, name] of sizes) run("sips", ["-z", String(px), String(px), ICON_PNG, "--out", join(iconset, `${name}.png`)], { stdio: "ignore" });
  const resources = join(contents, "Resources");
  run("iconutil", ["-c", "icns", iconset, "-o", join(resources, "calixto.icns")]);
  rmSync(iconset, { recursive: true, force: true });
  rmSync(join(resources, "electron.icns"), { force: true });
  rmSync(join(resources, "default_app.asar"), { force: true });

  const info = join(contents, "Info.plist");
  plist(info, "CFBundleExecutable", NAME);
  plist(info, "CFBundleName", NAME);
  plist(info, "CFBundleDisplayName", NAME);
  plist(info, "CFBundleIdentifier", BUNDLE_ID);
  plist(info, "CFBundleIconFile", "calixto.icns");
  plist(info, "CFBundleShortVersionString", VERSION);
  plist(info, "CFBundleVersion", VERSION);

  stageApp({ root: ROOT, resourcesApp: join(resources, "app") });

  // Alterar o pacote invalida a assinatura que veio com o Electron; no Apple Silicon um app com assinatura inválida nem abre.
  // A assinatura "ad hoc" (-) não é a da Apple: o Gatekeeper ainda pede "Abrir" na primeira vez (veja o README).
  console.log("Assinando (ad hoc)...");
  run("codesign", ["--force", "--deep", "--sign", "-", app]);

  const base = `Calixto-AI-${VERSION}-mac-${ARCH}`;
  const zip = join(OUT_DIR, `${base}.zip`);
  rmSync(zip, { force: true });
  run("ditto", ["-c", "-k", "--keepParent", app, zip]);

  const stage = join(OUT_DIR, "dmg-stage");
  rmSync(stage, { recursive: true, force: true });
  mkdirSync(stage);
  run("ditto", [app, join(stage, `${NAME}.app`)]);
  symlinkSync("/Applications", join(stage, "Applications"));
  const dmg = join(OUT_DIR, `${base}.dmg`);
  rmSync(dmg, { force: true });
  run("hdiutil", ["create", "-volname", NAME, "-srcfolder", stage, "-ov", "-format", "UDZO", dmg]);
  rmSync(stage, { recursive: true, force: true });
  console.log(`App: ${app}\nDMG: ${dmg}\nZIP: ${zip}`);
}

function packageLinux() {
  const dir = join(OUT_DIR, `Calixto-linux-${ARCH}`);
  rmSync(dir, { recursive: true, force: true });
  console.log("Copiando o runtime...");
  cpSync(ELECTRON_DIST, dir, { recursive: true, verbatimSymlinks: true });
  renameSync(join(dir, "electron"), join(dir, "calixto-ai"));
  rmSync(join(dir, "resources", "default_app.asar"), { force: true });
  stageApp({ root: ROOT, resourcesApp: join(dir, "resources", "app") });
  copyFileSync(ICON_PNG, join(dir, "calixto-ai.png"));

  // Instalador: copia para ~/.local/share, cria o comando `calixto-ai` e a entrada no menu de aplicativos.
  const install = `#!/bin/sh
# Instala o Calixto AI para o seu usuário (não precisa de root).
set -e
here=$(cd "$(dirname "$0")" && pwd)
dest="$HOME/.local/share/calixto-ai"
bin="$HOME/.local/bin"
mkdir -p "$dest" "$bin" "$HOME/.local/share/applications"
rm -rf "$dest"
cp -R "$here" "$dest"
rm -f "$dest/install.sh"
# O Electron só liga o sandbox do Chromium se o chrome-sandbox for do root com setuid; senão ele não abre. Sem isso, usamos --no-sandbox.
cat > "$bin/calixto-ai" <<'LAUNCH'
#!/bin/sh
d="$HOME/.local/share/calixto-ai"
if [ -u "$d/chrome-sandbox" ] && [ "$(stat -c %U "$d/chrome-sandbox" 2>/dev/null)" = "root" ]; then
  exec "$d/calixto-ai" "$@"
fi
exec "$d/calixto-ai" --no-sandbox "$@"
LAUNCH
chmod +x "$bin/calixto-ai"
cat > "$HOME/.local/share/applications/calixto-ai.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Calixto AI
Comment=Agentes de IA num canvas infinito
Exec=$bin/calixto-ai
Icon=$dest/calixto-ai.png
Terminal=false
Categories=Development;
StartupWMClass=calixto-ai
DESKTOP
echo "Calixto AI instalado. Abra pelo menu de aplicativos ou rode: calixto-ai"
case ":$PATH:" in *":$bin:"*) ;; *) echo "Obs.: adicione $bin ao seu PATH para usar o comando calixto-ai." ;; esac
`;
  writeFileSync(join(dir, "install.sh"), install, "utf8");
  chmodSync(join(dir, "install.sh"), 0o755);
  chmodSync(join(dir, "calixto-ai"), 0o755);

  const archive = join(OUT_DIR, `Calixto-AI-${VERSION}-linux-${ARCH}.tar.gz`);
  rmSync(archive, { force: true });
  run("tar", ["-czf", archive, "-C", OUT_DIR, `Calixto-linux-${ARCH}`]);
  console.log(`Pasta: ${dir}\nArquivo: ${archive}`);
}
