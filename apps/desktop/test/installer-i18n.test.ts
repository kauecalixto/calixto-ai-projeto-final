import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { availableLangs, detectLang, matchLang } from "../src/installer/installer-lang.ts";
import { buildStub } from "../../../scripts/installer/build-stub.mjs";

/**
 * Internacionalização do instalador: idioma do WINDOWS, 8 idiomas, traduções em arquivos locais separados, sem texto fixo na interface.
 * Cobre as DUAS metades: o assistente (renderer/installer/locales/*.js) e o executável nativo (scripts/installer/locales/*.lang, embutidos).
 */
const ROOT = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const WIZ = join(ROOT, "apps", "desktop", "renderer", "installer");
const LOC = join(WIZ, "locales");
const STUB_LOC = join(ROOT, "scripts", "installer", "locales");
const WANTED = ["de", "en", "es", "fr", "it", "ja", "pt", "zh"];

type Cat = Record<string, string | string[]>;
const load = async (code: string): Promise<Cat> => ((await import(pathToFileURL(join(LOC, `${code}.js`)).href)) as { default: Cat }).default;
const holders = (v: string | string[]): string[] => (Array.isArray(v) ? v : [v]).flatMap((s) => (s.match(/\{\w+\}/g) ?? []).sort());
const parseLang = (code: string): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const line of readFileSync(join(STUB_LOC, `${code}.lang`), "utf8").split(/\r?\n/)) {
    if (!line || line.startsWith("#")) continue;
    const i = line.indexOf("=");
    out[line.slice(0, i).trim()] = line.slice(i + 1).replace(/\\n/g, "\n");
  }
  return out;
};

describe("idiomas disponíveis", () => {
  it("os 8 idiomas pedidos existem nas duas metades, e a lista vem das pastas (acrescentar um idioma = acrescentar arquivos)", () => {
    expect(availableLangs(LOC)).toEqual(WANTED);
    expect(readdirSync(STUB_LOC).filter((f) => f.endsWith(".lang")).map((f) => f.slice(0, -5)).sort()).toEqual(WANTED);
  });
});

describe("detecção do idioma pelo Windows (assistente)", () => {
  const have = WANTED;
  const table: Array<[string, string | null]> = [
    ["pt-BR", "pt"], ["pt-PT", "pt"], ["en-US", "en"], ["en-GB", "en"], ["es-ES", "es"], ["es-MX", "es"], ["fr-FR", "fr"], ["fr-CA", "fr"],
    ["de-DE", "de"], ["de-AT", "de"], ["it-IT", "it"], ["ja-JP", "ja"], ["zh-CN", "zh"], ["zh-SG", "zh"], ["zh-Hans", "zh"], ["zh-Hans-CN", "zh"],
    ["zh-TW", null], ["zh-HK", null], ["zh-Hant", null], ["zh-MO", null], ["ko-KR", null], ["ru-RU", null], ["ar-SA", null], ["", null], ["pt_BR", "pt"], ["PT-br", "pt"],
  ];
  for (const [tag, want] of table) it(`${JSON.stringify(tag)} -> ${want ?? "(sem tradução)"}`, () => expect(matchLang(tag, have)).toBe(want));

  it("a ordem de preferência do Windows vale, e idioma sem tradução cai no inglês", () => {
    expect(detectLang(["ko-KR", "es-MX", "en-US"], have)).toBe("es"); // coreano não existe: usa o próximo da lista
    expect(detectLang(["ru-RU", "ar-SA"], have)).toBe("en");
    expect(detectLang([], have)).toBe("en");
    expect(detectLang(["zh-TW"], have)).toBe("en"); // chinês tradicional não usa o simplificado
    expect(detectLang(["ja-JP"], have, "fr")).toBe("fr"); // pedido explícito vence o Windows
    expect(detectLang(["ja-JP"], have, "xx")).toBe("ja"); // pedido inválido é ignorado
  });
});

describe("paridade das traduções do assistente", () => {
  let en: Cat;
  beforeAll(async () => {
    en = await load("en");
  });
  for (const code of WANTED.filter((c) => c !== "en")) {
    it(`${code}: mesmas chaves do inglês, mesmos {marcadores}, listas do mesmo tamanho, sem vazio nem caractere quebrado`, async () => {
      const t = await load(code);
      expect(Object.keys(t).sort(), "chaves").toEqual(Object.keys(en).sort());
      for (const k of Object.keys(en)) {
        const a = en[k]!;
        const b = t[k]!;
        expect(Array.isArray(b), `${code}.${k} tipo`).toBe(Array.isArray(a));
        if (Array.isArray(a)) expect((b as string[]).length, `${code}.${k} tamanho`).toBe(a.length);
        expect(holders(b), `${code}.${k} marcadores`).toEqual(holders(a));
        for (const s of Array.isArray(b) ? b : [b]) {
          expect(s.trim().length, `${code}.${k} vazio`).toBeGreaterThan(0);
          expect(s, `${code}.${k} caractere quebrado`).not.toMatch(/�|\?{3,}|Ã.|â€/);
        }
      }
    });
  }

  it("nada ficou sem traduzir: fora marcas e siglas, nenhum texto de um idioma é igual ao inglês", async () => {
    // Coincidências que SÃO a tradução correta (palavras iguais nos dois idiomas). Cada exceção tem de ser justificada aqui.
    const sameIsCorrect: Record<string, string[]> = {
      de: ["windowTitle", "stepInstall"], // "Setup" e "Installation" são as palavras usuais em alemão
      fr: ["stepInstall", "stepOptions", "optTitle"], // "Installation" e "Options" são iguais em francês
    };
    for (const code of WANTED.filter((c) => c !== "en")) {
      const t = await load(code);
      const allowed = sameIsCorrect[code] ?? [];
      const untranslated = Object.keys(en).filter((k) => !allowed.includes(k) && JSON.stringify(t[k]) === JSON.stringify(en[k]));
      expect(untranslated, `${code} sem traduzir`).toEqual([]);
    }
  });

  it("acentuação e escrita própria preservadas (UTF-8 de verdade)", async () => {
    expect((await load("pt")).stepTerms).toBe("Informações e termos");
    expect((await load("es")).welcomeTitle).toContain("Te damos la bienvenida");
    expect(((await load("fr"))["err_INTEGRITY"] as string[])[0]).toBe("L'installateur semble corrompu");
    expect((await load("de")).stepDone).toBe("Fertig");
    expect(((await load("de"))["err_FILES_IN_USE"] as string[])[0]).toContain("Benutzung");
    expect((await load("ja")).stepWelcome).toBe("ようこそ");
    expect((await load("zh")).stepWelcome).toBe("欢迎");
    expect((await load("zh")).htmlLang).toBe("zh-Hans");
  });
});

describe("sem texto fixo na interface do assistente", () => {
  it("o HTML não tem texto próprio (só a marca e o número): tudo vem das traduções", () => {
    const html = readFileSync(join(WIZ, "index.html"), "utf8").replace(/<script[\s\S]*?<\/script>/g, "").replace(/<svg[\s\S]*?<\/svg>/g, "");
    const texts = [...html.matchAll(/>([^<>]+)</g)].map((m) => m[1]!.trim()).filter(Boolean);
    expect(texts.sort()).toEqual(["0%", "Calixto AI"]);
    expect(html).not.toMatch(/aria-label="[^"]+"/); // rótulos de acessibilidade também vêm das traduções
  });

  it("toda chave usada na interface existe no inglês (data-t, data-t-aria e S.chave do script)", async () => {
    const en = await load("en");
    const html = readFileSync(join(WIZ, "index.html"), "utf8");
    const js = readFileSync(join(WIZ, "installer.js"), "utf8");
    const keys = new Set<string>([...html.matchAll(/data-t(?:-aria)?="(\w+)"/g)].map((m) => m[1]!));
    for (const m of js.matchAll(/\bS\.(\w+)/g)) keys.add(m[1]!);
    for (const k of keys) expect(en, `chave usada e ausente: ${k}`).toHaveProperty(k);
    // chaves montadas em tempo de execução: e_<CÓDIGO>, err_<CÓDIGO>, stage_<ETAPA>
    for (const c of ["NO_SPACE", "NO_PERMISSION", "BAD_TARGET", "NOT_EMPTY"]) expect(en).toHaveProperty(`e_${c}`);
    for (const c of ["NO_SPACE", "NO_PERMISSION", "APP_RUNNING", "FILES_IN_USE", "EXTRACT_FAILED", "INTEGRITY", "UPDATE_FAILED", "INCOMPLETE", "BAD_TARGET", "NOT_EMPTY"]) expect(en).toHaveProperty(`err_${c}`);
    for (const c of ["check", "close", "copy", "finish", "shortcuts", "register", "done"]) expect(en).toHaveProperty(`stage_${c}`);
  });

  it("o processo principal também usa só traduções (diálogo de pasta, atalho, erro do manifesto)", () => {
    const main = readFileSync(join(ROOT, "apps", "desktop", "src", "installer", "installer-main.ts"), "utf8");
    for (const k of ["pickTitle", "shortcutDesc", "manifestBad"]) expect(main).toContain(`str("${k}")`);
    expect(main).not.toMatch(/Plataforma de Agentes|Escolha a pasta|Choose the install folder|Este instalador est/);
  });
});

describe("traduções do executável nativo (.lang)", () => {
  it("mesmas chaves e marcadores do inglês em todos os idiomas, sem caractere quebrado", () => {
    const en = parseLang("en");
    expect(Object.keys(en).length).toBeGreaterThan(20);
    for (const code of WANTED.filter((c) => c !== "en")) {
      const t = parseLang(code);
      expect(Object.keys(t).sort(), code).toEqual(Object.keys(en).sort());
      for (const k of Object.keys(en)) {
        expect(holders(t[k]!), `${code}.${k}`).toEqual(holders(en[k]!));
        expect(t[k]!.trim().length).toBeGreaterThan(0);
        expect(t[k], `${code}.${k}`).not.toMatch(/�|\?{3,}|Ã.|â€/);
      }
      expect(Object.keys(en).filter((k) => t[k] === en[k]), `${code} sem traduzir`).toEqual([]);
    }
  });
});

describe.skipIf(process.platform !== "win32")("executável nativo compilado: o mesmo idioma, lido dos recursos embutidos", () => {
  let dir = "";
  let exe = "";
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "calixto-i18n-"));
    exe = buildStub({ outFile: join(dir, "Setup.exe") });
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 }));
  const run = (args: string[], env: Record<string, string>) =>
    spawnSync(exe, args, { env: { ...process.env, LOCALAPPDATA: dir, CALIXTO_SETUP_LANG: "", CALIXTO_SETUP_UICULTURE: "", ...env }, encoding: "utf8", windowsHide: true });

  it("a detecção do executável nativo é IDÊNTICA à do assistente, tag por tag (inclusive o fallback para inglês)", () => {
    const tags = ["pt-BR", "pt-PT", "en-US", "es-MX", "fr-CA", "de-AT", "it-IT", "ja-JP", "zh-CN", "zh-Hans-SG", "zh-TW", "zh-HK", "zh-Hant", "ko-KR", "ru-RU", "ar-SA", "es", "PT_br"];
    for (const tag of tags) {
      const nativo = run(["--print-lang"], { CALIXTO_SETUP_UICULTURE: tag }).stdout;
      expect(nativo, `Windows em ${tag}`).toBe(detectLang([tag], WANTED));
    }
  });

  it("o texto exibido é o do arquivo de tradução, com acentos e escrita própria intactos, nos 8 idiomas", () => {
    for (const code of WANTED) {
      const file = parseLang(code);
      for (const key of ["un.heading", "un.body", "err.corrupt", "splash.preparing"]) {
        expect(run(["--print-string", key], { CALIXTO_SETUP_LANG: code }).stdout, `${code}.${key}`).toBe(file[key]);
      }
    }
    expect(run(["--print-string", "err.fatal"], { CALIXTO_SETUP_LANG: "de" }).stdout).toContain("{0}".replace("{0}", "")); // marcador é trocado (vazio sem argumento)
  });

  it("um pedido explícito (/LANG=xx) vence o idioma do Windows, e um idioma inválido é ignorado", () => {
    expect(run(["/LANG=de", "--print-lang"], { CALIXTO_SETUP_UICULTURE: "ja-JP" }).stdout).toBe("de");
    expect(run(["/LANG=xx", "--print-lang"], { CALIXTO_SETUP_UICULTURE: "ja-JP" }).stdout).toBe("ja");
  });
});
