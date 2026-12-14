// Troca a identidade do executável empacotado: ícone, nome, empresa e descrição que o Windows mostra em
// Propriedades › Detalhes, no Gerenciador de Tarefas, na barra de tarefas e nas notificações.
// Usa `rcedit` (dependência de desenvolvimento) para reescrever os recursos do PE.
// Uso: node scripts/brand-exe.mjs <caminho do .exe>   (o script de empacotamento chama brandExe() direto)
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { rcedit } from "rcedit";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ICON = join(ROOT, "apps/desktop/assets/icon.ico");

/** `version` precisa ser numérica (a.b.c.d); `productVersion` e `comments` aceitam texto (ex.: 0.1.0-dev.20261118.abc123def). */
export async function brandExe(exePath, version = "0.1.0", opts = {}) {
  await rcedit(exePath, {
    icon: ICON,
    "file-version": version,
    "product-version": version,
    "version-string": {
      ProductName: "Calixto AI",
      FileDescription: "Calixto AI",
      CompanyName: "Calixto AI",
      InternalName: "Calixto",
      OriginalFilename: "Calixto.exe",
      LegalCopyright: "Calixto AI",
      Comments: opts.comments ?? "",
    },
  });
  // O rcedit regrava o texto de ProductVersion com o número quando "product-version" é aplicado: em uma segunda
  // chamada o texto legível (ex.: 0.1.0-dev.20261118.abc123def) passa a aparecer nas Propriedades do arquivo.
  if (opts.productVersion && opts.productVersion !== version) {
    await rcedit(exePath, { "version-string": { ProductVersion: opts.productVersion } });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const target = process.argv[2];
  if (!target) throw new Error("Uso: node scripts/brand-exe.mjs <caminho do .exe>");
  await brandExe(resolve(target));
  console.log(`Identidade aplicada em ${target}`);
}
