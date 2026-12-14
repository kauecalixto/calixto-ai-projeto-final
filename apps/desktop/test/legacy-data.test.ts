import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { migrateLegacyData } from "../src/legacy-data.ts";

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

/** appData/home de mentira com os dados da versão antiga (OpenCanvas AI). */
function world() {
  const base = mkdtempSync(join(tmpdir(), "calixto-legacy-"));
  dirs.push(base);
  const appData = join(base, "AppData");
  const home = join(base, "home");
  const legacy = join(appData, "opencanvas-ai");
  mkdirSync(join(legacy, "backups"), { recursive: true });
  mkdirSync(join(legacy, "Local Storage", "leveldb"), { recursive: true });
  mkdirSync(join(legacy, "Cache"), { recursive: true });
  writeFileSync(join(legacy, "opencanvas.db"), "BANCO-ANTIGO");
  writeFileSync(join(legacy, "opencanvas.db-wal"), "WAL-ANTIGO");
  writeFileSync(join(legacy, "backups", "b1.db"), "BACKUP");
  writeFileSync(join(legacy, "Local Storage", "leveldb", "000003.log"), "CONFIG");
  writeFileSync(join(legacy, "Cache", "lixo"), "CACHE");
  mkdirSync(join(home, ".opencanvas", "workspaces", "w1"), { recursive: true });
  writeFileSync(join(home, ".opencanvas", "workspaces", "w1", "nota.md"), "NOTA");
  return { appData, home, legacy, userData: join(appData, "calixto-ai") };
}

describe("dados do OpenCanvas AI acompanham o usuário para o Calixto AI", () => {
  it("copia banco, backups, configurações e notas; não leva cache; não apaga a origem", () => {
    const w = world();
    const r = migrateLegacyData(w);
    expect(r).toEqual({ userData: true, home: true });
    expect(readFileSync(join(w.userData, "calixto.db"), "utf8")).toBe("BANCO-ANTIGO");
    expect(readFileSync(join(w.userData, "calixto.db-wal"), "utf8")).toBe("WAL-ANTIGO");
    expect(readFileSync(join(w.userData, "backups", "b1.db"), "utf8")).toBe("BACKUP");
    expect(readFileSync(join(w.userData, "Local Storage", "leveldb", "000003.log"), "utf8")).toBe("CONFIG");
    expect(existsSync(join(w.userData, "Cache"))).toBe(false);
    expect(readFileSync(join(w.home, ".calixto", "workspaces", "w1", "nota.md"), "utf8")).toBe("NOTA");
    // a versão antiga continua intacta (pode estar aberta ou ser reinstalada)
    expect(readFileSync(join(w.legacy, "opencanvas.db"), "utf8")).toBe("BANCO-ANTIGO");
    expect(existsSync(join(w.home, ".opencanvas", "workspaces", "w1", "nota.md"))).toBe(true);
  });

  it("não sobrescreve um banco novo que já existe (migra só uma vez)", () => {
    const w = world();
    mkdirSync(w.userData, { recursive: true });
    writeFileSync(join(w.userData, "calixto.db"), "BANCO-NOVO");
    const r = migrateLegacyData(w);
    expect(r.userData).toBe(false);
    expect(readFileSync(join(w.userData, "calixto.db"), "utf8")).toBe("BANCO-NOVO");
  });

  it("não migra para uma pasta que não é a padrão do app (teste ou outra instância)", () => {
    const w = world();
    const outra = join(w.appData, "..", "userdata-de-teste");
    expect(migrateLegacyData({ ...w, userData: outra })).toEqual({ userData: false, home: false });
    expect(existsSync(outra)).toBe(false);
    expect(existsSync(join(w.home, ".calixto"))).toBe(false);
  });

  it("instalação nova (sem dados antigos) não faz nada", () => {
    const base = mkdtempSync(join(tmpdir(), "calixto-legacy-"));
    dirs.push(base);
    const r = migrateLegacyData({ appData: join(base, "a"), userData: join(base, "a", "calixto-ai"), home: join(base, "h") });
    expect(r).toEqual({ userData: false, home: false });
    expect(existsSync(join(base, "a", "calixto-ai"))).toBe(false);
  });
});
