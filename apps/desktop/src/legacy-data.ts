import { cpSync, existsSync, mkdirSync } from "node:fs";
import { basename, join } from "node:path";

/** O que a versão anterior (OpenCanvas AI) guardou e que precisa acompanhar o usuário para o Calixto AI. */
const LEGACY_APPDATA_NAME = "opencanvas-ai";
const CURRENT_APPDATA_NAME = "calixto-ai";
// Só dados do usuário (nada de caches do navegador). O Local Storage continua valendo porque a origem interna do app não mudou.
const USER_ENTRIES = ["backups", "Local Storage", "IndexedDB", "Session Storage", "Preferences", "Local State"];
const DB_FILES: ReadonlyArray<readonly [string, string]> = [
  ["opencanvas.db", "calixto.db"],
  ["opencanvas.db-wal", "calixto.db-wal"],
];

export interface LegacyMigration {
  readonly userData: boolean;
  readonly home: boolean;
}

/**
 * Primeira abertura depois da mudança de nome: COPIA (nunca move nem apaga) os dados da pasta antiga para a nova.
 * Só age na pasta padrão do app (um `--user-data-dir` de teste ou de outra instalação nunca recebe os dados do usuário)
 * e só quando a pasta nova ainda não tem banco: depois disso a pasta antiga é ignorada para sempre.
 */
export function migrateLegacyData(o: { appData: string; userData: string; home: string }): LegacyMigration {
  const result = { userData: false, home: false };

  const legacyDir = join(o.appData, LEGACY_APPDATA_NAME);
  if (basename(o.userData) === CURRENT_APPDATA_NAME && existsSync(join(legacyDir, "opencanvas.db")) && !existsSync(join(o.userData, "calixto.db"))) {
    mkdirSync(o.userData, { recursive: true });
    for (const [from, to] of DB_FILES) {
      if (existsSync(join(legacyDir, from))) cpSync(join(legacyDir, from), join(o.userData, to));
    }
    for (const name of USER_ENTRIES) {
      if (existsSync(join(legacyDir, name)) && !existsSync(join(o.userData, name))) cpSync(join(legacyDir, name), join(o.userData, name), { recursive: true });
    }
    result.userData = true;
  }

  // Notas e histórico dos terminais ficavam em ~/.opencanvas
  const legacyHome = join(o.home, ".opencanvas");
  const currentHome = join(o.home, ".calixto");
  if (basename(o.userData) === CURRENT_APPDATA_NAME && existsSync(legacyHome) && !existsSync(currentHome)) {
    cpSync(legacyHome, currentHome, { recursive: true });
    result.home = true;
  }
  return result;
}
