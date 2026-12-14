import { spawn, spawnSync, execFileSync, type ChildProcess } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, closeSync, readFileSync, readSync, readdirSync, rmSync, statSync, truncateSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/**
 * Instalador gráfico REAL (dist/Calixto-AI-Installer-*.exe, gerado por `pnpm package:win`): stub nativo + payload + assistente.
 * Modo silencioso (/S) para automação; sem janela, mas pelo mesmo caminho do assistente (mesma cópia conferida, mesma troca com reversão).
 * TEMP, APPDATA, LOCALAPPDATA, atalhos e a sub-chave do registro são desviados para locais de teste: nada real é tocado.
 * Só roda com CALIXTO_INSTALLER_TEST=1 e depois de `pnpm package:win`.
 */
const WIN = process.platform === "win32";
const ROOT = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const DIST = join(ROOT, "dist");
const SETUP = (() => {
  try {
    const all = readdirSync(DIST).filter((f) => /^Calixto-AI-Installer-.*\.exe$/.test(f));
    all.sort((a, b) => statSync(join(DIST, b)).mtimeMs - statSync(join(DIST, a)).mtimeMs);
    return all[0] ? join(DIST, all[0]) : "";
  } catch {
    return "";
  }
})();
const enabled = WIN && process.env["CALIXTO_INSTALLER_TEST"] === "1" && Boolean(SETUP);

let sandbox = "";
let reg = "";
const killers: Array<() => void> = [];
beforeEach(() => {
  sandbox = mkdtempSync(join(tmpdir(), "calixto-gui-"));
  for (const d of ["temp", "appdata", "local", "shortcuts"]) mkdirSync(join(sandbox, d), { recursive: true });
  reg = `CalixtoAI-Test-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
});
afterEach(() => {
  for (const k of killers.splice(0)) {
    try {
      k();
    } catch {
      // já encerrado
    }
  }
  try {
    execFileSync("reg.exe", ["delete", `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${reg}`, "/f"], { stdio: "ignore" });
  } catch {
    // não existia
  }
  try {
    execFileSync("icacls", [sandbox, "/remove:d", process.env["USERNAME"] ?? "", "/t", "/c", "/q"], { stdio: "ignore" });
  } catch {
    // sem ACL negada
  }
  rmSync(sandbox, { recursive: true, force: true, maxRetries: 30, retryDelay: 300 });
});

const env = (extra: Record<string, string> = {}): NodeJS.ProcessEnv => ({
  ...process.env,
  TEMP: join(sandbox, "temp"), TMP: join(sandbox, "temp"), APPDATA: join(sandbox, "appdata"), LOCALAPPDATA: join(sandbox, "local"),
  CALIXTO_SHORTCUT_DIR: join(sandbox, "shortcuts"), CALIXTO_REG_SUBKEY: reg, CALIXTO_NO_LAUNCH: "1", CALIXTO_CLOSE_WAIT_MS: "1500", ...extra,
});
const logsDir = () => join(sandbox, "local", "Calixto AI", "installer-logs");
const tempLeft = () => readdirSync(join(sandbox, "temp")).filter((n) => /^Calixto(Setup|Uninstall)-/.test(n));
const run = (exe: string, args: string[], e: NodeJS.ProcessEnv = env(), timeout = 240_000) => spawnSync(exe, args, { env: e, timeout, windowsHide: true });
const install = (dest: string, extra: string[] = [], e: NodeJS.ProcessEnv = env()) => run(SETUP, ["/S", `/D=${dest}`, ...extra], e);
const regDump = () => {
  try {
    return execFileSync("reg.exe", ["query", `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${reg}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return "";
  }
};
const lnk = (kind: "Desktop" | "StartMenu") => join(sandbox, "shortcuts", kind, "Calixto AI.lnk");
const version = (dest: string) => (JSON.parse(readFileSync(join(dest, "resources", "app", "BUILD-INFO.json"), "utf8")) as { version: string }).version;
const settle = async (cond: () => boolean, ms = 10_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end && !cond()) await new Promise((r) => setTimeout(r, 200));
  return cond();
};

describe.skipIf(!enabled)("instalador gráfico real (Setup.exe nativo + assistente)", () => {
  it("instalação limpa em pasta personalizada: arquivos, atalhos, registro, log, nada sobrando e o app abre", { timeout: 360_000 }, async () => {
    const dest = join(sandbox, "Meus Programas", "Calixto AI");
    const r = install(dest);
    expect(r.status, String(r.stderr)).toBe(0);
    expect(existsSync(join(dest, "Calixto.exe"))).toBe(true);
    expect(existsSync(join(dest, "Uninstall.exe"))).toBe(true);
    expect(existsSync(join(dest, "manifest.json"))).toBe(false);
    expect(existsSync(join(dest, "resources", "app", "apps", "desktop", "renderer", "installer", "installer.js"))).toBe(true); // o assistente vai junto no app
    expect(version(dest)).toBe("0.1.0"); // só a versão do programa, sem data nem commit
    expect(existsSync(lnk("Desktop"))).toBe(true);
    expect(existsSync(lnk("StartMenu"))).toBe(true);
    const k = regDump();
    expect(k).toContain("DisplayName");
    expect(k).toContain(dest);
    expect(k).toContain("UninstallString");
    expect(k).toContain("DisplayVersion");
    expect(tempLeft()).toEqual([]); // nenhum arquivo temporário do instalador ficou
    expect(existsSync(`${dest}.new`) || existsSync(`${dest}.old`)).toBe(false);
    const logs = readdirSync(logsDir());
    expect(logs.length).toBe(1);
    expect(readFileSync(join(logsDir(), logs[0]!), "utf8")).toMatch(/payload verificado[\s\S]*instalado:/);

    // inicialização depois de instalar: o app instalado abre de verdade
    const userData = join(sandbox, "perfil");
    const app = await electron.launch({ executablePath: join(dest, "Calixto.exe"), args: [join(dest, "resources", "app"), `--user-data-dir=${userData}`], env: { ...(process.env as Record<string, string>), CALIXTO_E2E: "1" }, timeout: 60_000 });
    try {
      const page = await app.firstWindow();
      await page.waitForSelector("body[data-ready=true]", { state: "attached", timeout: 60_000 });
    } finally {
      await app.close();
    }
  });

  it("atualização: troca a versão, preserva dados e configurações, remove arquivos velhos e passa a registrar o app", { timeout: 480_000 }, () => {
    const dest = join(sandbox, "Calixto AI");
    expect(install(dest).status).toBe(0);
    // estado "versão anterior": versão velha, arquivo que a nova não tem, sem entrada no Windows (como o instalador antigo deixava)
    writeFileSync(join(dest, "resources", "app", "BUILD-INFO.json"), JSON.stringify({ version: "0.0.1-antiga" }));
    writeFileSync(join(dest, "sobra-da-antiga.dll"), "x");
    rmSync(join(dest, "Uninstall.exe"));
    execFileSync("reg.exe", ["delete", `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${reg}`, "/f"], { stdio: "ignore" });
    // dados do usuário (no perfil, fora da pasta do programa)
    const data = join(sandbox, "appdata", "calixto-ai");
    mkdirSync(data, { recursive: true });
    writeFileSync(join(data, "calixto.db"), "BANCO DO USUARIO");
    mkdirSync(join(sandbox, "appdata", "@calixto"), { recursive: true });
    writeFileSync(join(sandbox, "appdata", "@calixto", "nota.md"), "MINHA NOTA");
    expect(regDump()).toBe("");

    const r = install(dest);
    expect(r.status, String(r.stderr)).toBe(0);
    expect(version(dest)).toBe("0.1.0"); // só a versão do programa, sem data nem commit
    expect(existsSync(join(dest, "sobra-da-antiga.dll"))).toBe(false);
    expect(existsSync(join(dest, "Uninstall.exe"))).toBe(true);
    expect(regDump()).toContain(dest); // agora registrado: dá para desinstalar pelo Windows
    expect(readFileSync(join(data, "calixto.db"), "utf8")).toBe("BANCO DO USUARIO"); // dados intactos
    expect(readFileSync(join(sandbox, "appdata", "@calixto", "nota.md"), "utf8")).toBe("MINHA NOTA");
    expect(tempLeft()).toEqual([]);
    expect(existsSync(`${dest}.old`) || existsSync(`${dest}.new`)).toBe(false);
  });

  it.skipIf(!process.env["CALIXTO_PREV_INSTALLER"])("atualização a partir do instalador ANTIGO de verdade (IExpress): preserva tudo e passa a ser registrado/desinstalável", { timeout: 600_000 }, () => {
    const prev = process.env["CALIXTO_PREV_INSTALLER"]!;
    const dest = join(sandbox, "Calixto AI");
    // o instalador antigo, exatamente como ele roda hoje (variáveis de pasta, atalhos e sem abrir o app)
    const old = run(prev, [], env({ CALIXTO_INSTALL_DIR: dest }), 300_000);
    expect(old.status, String(old.stderr)).toBe(0);
    expect(existsSync(join(dest, "Calixto.exe"))).toBe(true);
    expect(existsSync(join(dest, "Uninstall.exe"))).toBe(false); // o antigo não tinha desinstalador
    expect(regDump()).toBe(""); // nem entrada no Windows
    const oldVersion = version(dest);
    const data = join(sandbox, "appdata", "calixto-ai");
    mkdirSync(data, { recursive: true });
    writeFileSync(join(data, "calixto.db"), "BANCO ANTIGO");
    const r = install(dest);
    expect(r.status, String(r.stderr)).toBe(0);
    expect(version(dest)).not.toBe(oldVersion);
    expect(existsSync(join(dest, "Uninstall.exe"))).toBe(true);
    expect(regDump()).toContain(dest);
    expect(readFileSync(join(data, "calixto.db"), "utf8")).toBe("BANCO ANTIGO");
    expect(existsSync(`${dest}.old`)).toBe(false);
    // e agora dá para desinstalar pelo Windows
    expect(run(join(dest, "Uninstall.exe"), ["/S"]).status).toBe(0);
    expect(existsSync(dest)).toBe(false);
    expect(readFileSync(join(data, "calixto.db"), "utf8")).toBe("BANCO ANTIGO");
  });

  it("desinstalação pelo Windows: remove programa, atalhos e registro; os dados ficam (e só saem se o usuário pedir)", async () => {
    const dest = join(sandbox, "Calixto AI");
    expect(install(dest).status).toBe(0);
    const data = join(sandbox, "appdata", "calixto-ai");
    mkdirSync(data, { recursive: true });
    writeFileSync(join(data, "calixto.db"), "BANCO");
    const uninstallString = /UninstallString\s+REG_SZ\s+(.+)\r?\n/.exec(regDump())?.[1]?.trim() ?? "";
    expect(uninstallString).toContain("Uninstall.exe"); // é o que o Windows executa em "Desinstalar"

    const u = run(join(dest, "Uninstall.exe"), ["/S"]);
    expect(u.status, String(u.stderr)).toBe(0);
    expect(existsSync(dest)).toBe(false);
    expect(existsSync(lnk("Desktop"))).toBe(false);
    expect(existsSync(lnk("StartMenu"))).toBe(false);
    expect(regDump()).toBe("");
    expect(readFileSync(join(data, "calixto.db"), "utf8")).toBe("BANCO"); // dados mantidos
    expect(await settle(() => tempLeft().length === 0, 15_000), `sobrou: ${tempLeft().join(", ")}`).toBe(true); // a cópia do desinstalador se apaga

    // reinstala e desinstala pedindo para apagar os dados também
    expect(install(dest).status).toBe(0);
    const u2 = run(join(dest, "Uninstall.exe"), ["/S", "--remove-data"]);
    expect(u2.status, String(u2.stderr)).toBe(0);
    expect(existsSync(data)).toBe(false);
    expect(existsSync(dest)).toBe(false);
  });

  it("instalador ADULTERADO (um byte do payload trocado): recusa com código 20, nada é instalado e nada sobra", { timeout: 360_000 }, () => {
    const bad = join(sandbox, "Instalador-adulterado.exe");
    copyFileSync(SETUP, bad);
    const fd = openSync(bad, "r+");
    try {
      const at = Math.floor(statSync(bad).size / 2);
      const b = Buffer.alloc(1);
      readSync(fd, b, 0, 1, at);
      b[0] = (b[0]! + 1) & 0xff;
      writeSync(fd, b, 0, 1, at);
    } finally {
      closeSync(fd);
    }
    const dest = join(sandbox, "Calixto AI");
    const r = run(bad, ["/S", `/D=${dest}`]);
    expect(r.status).toBe(20);
    expect(existsSync(dest)).toBe(false);
    expect(regDump()).toBe("");
    expect(tempLeft()).toEqual([]);
    expect(readFileSync(join(logsDir(), readdirSync(logsDir())[0]!), "utf8")).toMatch(/SHA-256 do payload não confere/);
  });

  it("instalador TRUNCADO (download incompleto): recusa com código 20, sem instalar nada", { timeout: 240_000 }, () => {
    const bad = join(sandbox, "Instalador-truncado.exe");
    copyFileSync(SETUP, bad);
    truncateSync(bad, Math.floor(statSync(bad).size * 0.6));
    const dest = join(sandbox, "Calixto AI");
    expect(run(bad, ["/S", `/D=${dest}`]).status).toBe(20);
    expect(existsSync(dest)).toBe(false);
    expect(tempLeft()).toEqual([]);
  });

  it("Calixto ABERTO na pasta (programa de verdade em uso): o instalador o fecha e atualiza, sem deixar o processo antigo", { timeout: 360_000 }, async () => {
    const dest = join(sandbox, "Calixto AI");
    mkdirSync(dest, { recursive: true });
    copyFileSync(process.execPath, join(dest, "Calixto.exe")); // um "Calixto.exe" que está rodando
    const child: ChildProcess = spawn(join(dest, "Calixto.exe"), ["-e", "setTimeout(()=>{}, 120000)"], { stdio: "ignore" });
    killers.push(() => child.kill());
    await new Promise((r) => setTimeout(r, 1000));
    // sem manifesto de versão, a pasta só vale como "do Calixto" porque tem Calixto.exe: a atualização é permitida
    const r = install(dest);
    expect(r.status, String(r.stderr)).toBe(0);
    expect(await settle(() => child.exitCode !== null || child.killed, 5000)).toBe(true);
    expect(version(dest)).toBe("0.1.0"); // só a versão do programa, sem data nem commit
    expect(existsSync(`${dest}.old`)).toBe(false); // o processo antigo não ficou rodando dentro de uma pasta renomeada
  });

  it("sem permissão na pasta de destino (ACL negada de verdade): código 31, nada criado, mensagem no registro", { timeout: 240_000 }, () => {
    const locked = join(sandbox, "trancada");
    mkdirSync(locked);
    execFileSync("icacls", [locked, "/deny", `${process.env["USERNAME"]}:(OI)(CI)(W,WD,AD)`, "/q"], { stdio: "ignore" });
    const dest = join(locked, "Calixto AI");
    const r = install(dest);
    expect(r.status).toBe(31);
    expect(existsSync(dest)).toBe(false);
    expect(tempLeft()).toEqual([]);
    expect(readFileSync(join(logsDir(), readdirSync(logsDir())[0]!), "utf8")).toMatch(/FALHA NO_PERMISSION/);
  });

  it("arquivos em uso por outro programa (pasta de trabalho dentro dela): código 33 e a versão instalada continua intacta", { timeout: 360_000 }, async () => {
    const dest = join(sandbox, "Calixto AI");
    expect(install(dest).status).toBe(0);
    const before = version(dest);
    writeFileSync(join(dest, "marca-da-instalacao-anterior.txt"), "ANTERIOR");
    const child: ChildProcess = spawn(process.execPath, ["-e", "setTimeout(()=>{}, 120000)"], { cwd: dest, stdio: "ignore" });
    killers.push(() => child.kill());
    await new Promise((r) => setTimeout(r, 800));
    const r = install(dest);
    expect(r.status).toBe(33);
    expect(readFileSync(join(dest, "marca-da-instalacao-anterior.txt"), "utf8")).toBe("ANTERIOR"); // nada foi trocado
    expect(version(dest)).toBe(before);
    expect(existsSync(`${dest}.new`) || existsSync(`${dest}.old`)).toBe(false);
    expect(tempLeft()).toEqual([]);
  });

  it("pasta que não é do Calixto: código 39, nada é apagado nem sobrescrito", { timeout: 240_000 }, () => {
    const dest = join(sandbox, "Meus Documentos");
    mkdirSync(dest);
    writeFileSync(join(dest, "tese.docx"), "importante");
    expect(install(dest).status).toBe(39);
    expect(readFileSync(join(dest, "tese.docx"), "utf8")).toBe("importante");
    expect(existsSync(join(dest, "Calixto.exe"))).toBe(false);
  });

  it("idioma: o instalador FINAL entende o idioma do Windows e traz os 8 idiomas embutidos (sem arquivo solto nem internet)", () => {
    const say = (lang: string, key: string) => run(SETUP, ["--print-string", key], env({ CALIXTO_SETUP_LANG: lang })).stdout.toString("utf8");
    const detect = (tag: string, extra: string[] = []) => run(SETUP, [...extra, "--print-lang"], env({ CALIXTO_SETUP_UICULTURE: tag })).stdout.toString("utf8");
    expect(say("pt", "un.heading")).toBe("Desinstalar o Calixto AI?");
    expect(say("en", "un.heading")).toBe("Uninstall Calixto AI?");
    expect(say("es", "un.heading")).toBe("¿Desinstalar Calixto AI?");
    expect(say("fr", "un.heading")).toBe("Désinstaller Calixto AI ?");
    expect(say("de", "un.heading")).toBe("Calixto AI deinstallieren?");
    expect(say("it", "un.heading")).toBe("Disinstallare Calixto AI?");
    expect(say("ja", "un.heading")).toBe("Calixto AI をアンインストールしますか？");
    expect(say("zh", "un.heading")).toBe("要卸载 Calixto AI 吗？");
    for (const [tag, want] of [["pt-BR", "pt"], ["en-US", "en"], ["es-MX", "es"], ["fr-FR", "fr"], ["de-DE", "de"], ["it-IT", "it"], ["ja-JP", "ja"], ["zh-CN", "zh"], ["zh-TW", "en"], ["ko-KR", "en"], ["ru-RU", "en"]] as const) {
      expect(detect(tag), `Windows em ${tag}`).toBe(want);
    }
    expect(detect("ja-JP", ["/LANG=fr"])).toBe("fr"); // pedido explícito vence o idioma do Windows
  });

  it("modo com janela (sem /S): o preparo extrai, o assistente abre, e fechar a janela cancela com limpeza total", { timeout: 240_000 }, async () => {
    const e = env({ CALIXTO_SETUP_UICULTURE: "ja-JP" }); // Windows simulado em japonês
    const dest = join(sandbox, "Calixto AI");
    const child = spawn(SETUP, [`/D=${dest}`], { env: e, windowsHide: false, stdio: "ignore" });
    killers.push(() => child.kill());
    const temp = join(sandbox, "temp");
    // o assistente avisa que desenhou a primeira tela criando .wizard-ready na pasta temporária
    const ready = () => readdirSync(temp).some((n) => n.startsWith("CalixtoSetup-") && existsSync(join(temp, n, ".wizard-ready")));
    expect(await settle(ready, 120_000), "o assistente não abriu").toBe(true);
    expect(existsSync(dest)).toBe(false); // ainda não instalou: está esperando o usuário
    // fecha a janela do assistente como o usuário faria (WM_CLOSE, sem forçar)
    const out = execFileSync("powershell.exe", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process -Filter \"Name='Calixto.exe'\" | Where-Object { $_.CommandLine -match '--installer' } | Select-Object -ExpandProperty ProcessId"], { encoding: "utf8" }).trim().split(/\s+/).filter(Boolean);
    expect(out.length).toBeGreaterThan(0);
    const code = new Promise<number | null>((r) => child.once("exit", (c) => r(c)));
    for (const pid of out) {
      try {
        execFileSync("taskkill", ["/PID", pid], { stdio: "ignore" });
      } catch {
        // processo filho do Electron: só o principal tem janela
      }
    }
    expect(await code).toBe(3); // cancelado pelo usuário
    // o assistente EMPACOTADO descobriu os 8 idiomas nas pastas e escolheu o do Windows (e o executável nativo passou o mesmo)
    const log = readFileSync(join(logsDir(), readdirSync(logsDir())[0]!), "utf8");
    expect(log).toContain("idioma: ja (disponíveis: de, en, es, fr, it, ja, pt, zh)");
    expect(await settle(() => tempLeft().length === 0, 15_000), `sobrou: ${tempLeft().join(", ")}`).toBe(true);
    expect(existsSync(dest)).toBe(false);
    expect(regDump()).toBe("");
  });
});
