import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron, type ElectronApplication, type Page } from "playwright-core";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { APP_DIR, ELECTRON_PATH } from "./helpers.js";
import { buildStub } from "../../../scripts/installer/build-stub.mjs";

/**
 * Assistente gráfico de instalação, no Electron de verdade (`--installer --payload <pasta>`), com o executável auxiliar nativo real
 * (compilado pelo csc do Windows). Tudo em pastas temporárias; atalhos e registro apontam para locais de teste, nunca para os reais.
 * Capturas das telas: CALIXTO_DEMO_SHOTS=<pasta>.
 */
const WIN = process.platform === "win32";
const ROOT = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const shotDir = process.env["CALIXTO_DEMO_SHOTS"] ?? "";

let work = "";
let stub = "";
let app: ElectronApplication | null = null;
const killers: Array<() => void> = [];

beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), "calixto-wiz-"));
  stub = buildStub({ outFile: join(work, "stub", "Setup.exe"), fileVersion: "0.1.0.0", productVersion: "0.1.0-test" });
});
afterAll(() => {
  // a pasta de trabalho (payloads de ~100 MB cada) não pode ficar no TEMP depois dos testes
  if (work) rmSync(work, { recursive: true, force: true, maxRetries: 30, retryDelay: 300 });
});
afterEach(async () => {
  for (const k of killers.splice(0)) k();
  if (app) {
    try {
      await app.close();
    } catch {
      // já saiu
    }
    app = null;
  }
});

/** Payload de mentira, mas com arquivos de verdade (aleatórios, para o progresso e o SHA-256 terem o que fazer). */
function makePayload(dir: string, version = "7.7.7-test", mb = 90) {
  mkdirSync(join(dir, "resources", "app", "apps", "desktop", "assets"), { recursive: true });
  const files: Array<{ path: string; size: number; sha256: string }> = [];
  const put = (rel: string, data: Buffer) => {
    const full = join(dir, ...rel.split("/"));
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, data);
    files.push({ path: rel, size: data.length, sha256: sha(data) });
  };
  put("Calixto.exe", randomBytes(2_000_000));
  put("resources/app/BUILD-INFO.json", Buffer.from(JSON.stringify({ version })));
  for (let i = 0; i < 3; i++) put(`resources/app/blob-${i}.bin`, randomBytes((mb / 3) * 1048576));
  put("Uninstall.exe", readFileSync(stub));
  const total = files.reduce((n, f) => n + f.size, 0);
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({ version, totalBytes: total, files }));
  return { version, total, files };
}

interface Env { payload: string; dest: string; shortcuts: string; reg: string }
async function openWizard(e: Env, extra: Record<string, string> = {}): Promise<Page> {
  app = await electron.launch({
    executablePath: ELECTRON_PATH,
    args: [APP_DIR, "--installer", "--payload", e.payload, "--stub", stub],
    env: {
      ...(process.env as Record<string, string>),
      CALIXTO_INSTALL_DIR: e.dest, CALIXTO_SHORTCUT_DIR: e.shortcuts, CALIXTO_REG_SUBKEY: e.reg, CALIXTO_CLOSE_WAIT_MS: "1500",
      CALIXTO_SETUP_LOG: join(work, "wizard.log"), CALIXTO_NO_LAUNCH: "1", ...extra,
    },
    timeout: 60_000,
  });
  const page = await app.firstWindow();
  await page.waitForSelector("body[data-ready=true]", { state: "attached", timeout: 30_000 });
  return page;
}
const shot = async (page: Page, name: string) => {
  if (!shotDir) return;
  mkdirSync(shotDir, { recursive: true });
  await page.screenshot({ path: join(shotDir, `instalador-${name}.png`) }).catch(() => undefined);
};
const newEnv = (tag: string): Env => {
  const base = join(work, tag);
  mkdirSync(base, { recursive: true });
  return { payload: join(base, "payload"), dest: join(base, "Programs", "Calixto AI"), shortcuts: join(base, "shortcuts"), reg: `CalixtoAI-Test-${Date.now()}-${Math.floor(Math.random() * 1e6)}` };
};
const regQuery = (sub: string): string => {
  try {
    return execFileSync("reg.exe", ["query", `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${sub}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return "";
  }
};
const regDelete = (sub: string) => {
  try {
    execFileSync("reg.exe", ["delete", `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${sub}`, "/f"], { stdio: "ignore" });
  } catch {
    // não existia
  }
};
const exited = (a: ElectronApplication) => new Promise<number | null>((r) => a.process().once("exit", (c) => r(c)));

describe.skipIf(!WIN)("assistente gráfico de instalação", () => {
  it("fluxo completo pelas 6 telas: boas-vindas, termos, local, opções, instalação real e conclusão", { timeout: 180_000 }, async () => {
    const e = newEnv("fluxo");
    const p = makePayload(e.payload);
    const page = await openWizard(e);
    killers.push(() => regDelete(e.reg));
    const active = () => page.evaluate(() => document.querySelector(".page:not([hidden])")?.getAttribute("data-page"));
    const stepClasses = () => page.evaluate(() => Array.from(document.querySelectorAll("#steps li")).map((li) => `${(li as HTMLElement).dataset.step}:${li.className}`));

    // 1) boas-vindas
    expect(await active()).toBe("welcome");
    expect(await page.locator("h1").first().textContent()).toMatch(/Bem-vindo ao Calixto AI|Welcome to Calixto AI/);
    expect(await page.locator("#existing-callout").isVisible()).toBe(false); // instalação nova: sem aviso de atualização
    expect(await page.locator("#rail-ver").textContent()).toBe("v7.7.7-test");
    expect((await stepClasses())[0]).toContain("current");
    await shot(page, "1-boas-vindas");
    await page.click("#next");

    // 2) termos: só continua depois de aceitar
    expect(await active()).toBe("terms");
    expect(await page.locator("#next").isDisabled()).toBe(true);
    expect(await page.locator("#c-install").textContent()).toContain("7.7.7-test");
    expect((await page.locator("#terms-text").textContent())!.length).toBeGreaterThan(200);
    await page.locator("label:has(#accept)").click();
    expect(await page.locator("#next").isDisabled()).toBe(false);
    await shot(page, "2-termos");
    await page.click("#next");

    // 3) local: sugere a pasta, verifica permissão e espaço de verdade
    expect(await active()).toBe("location");
    expect(await page.inputValue("#dir")).toBe(e.dest);
    await page.waitForSelector("#dir-status.ok", { timeout: 10_000 });
    expect(await page.locator("#next").isDisabled()).toBe(false);
    expect(await page.locator("#meter-legend").textContent()).toMatch(/\d+ MB/);
    await shot(page, "3-local");
    // caminhos ruins desabilitam o botão e explicam, em português, o que fazer
    for (const bad of ["pasta\\relativa", "C:\\"]) {
      await page.fill("#dir", bad);
      await page.waitForSelector("#dir-status.bad", { timeout: 5000 });
      expect(await page.locator("#next").isDisabled(), bad).toBe(true);
      expect(await page.locator("#dir-status").textContent()).not.toMatch(/EACCES|ENOENT|BAD_TARGET|Error/);
    }
    await shot(page, "3b-local-invalido");
    await page.fill("#dir", e.dest);
    await page.waitForSelector("#dir-status.ok", { timeout: 10_000 });
    await page.click("#next");

    // 4) opções
    expect(await active()).toBe("options");
    expect(await page.locator("#o-desktop").isChecked()).toBe(true);
    await page.locator("#o-launch").evaluate((el) => (el as HTMLInputElement).click()); // não abrir o app no teste
    await shot(page, "4-opcoes");
    await page.click("#next");

    // 5) instalação com barra de progresso real (o valor sobe de verdade, 0 -> 100)
    const seen: number[] = [];
    const poll = setInterval(() => void page.evaluate(() => Number(document.getElementById("pct")?.getAttribute("aria-valuenow"))).then((v) => seen.push(v)).catch(() => undefined), 40);
    await page.waitForSelector('.page[data-page="done"]:not([hidden])', { timeout: 120_000 });
    clearInterval(poll);
    expect(Math.max(...seen)).toBeGreaterThan(0);
    expect(seen).toEqual([...seen].sort((a, b) => a - b)); // a barra nunca anda para trás

    // 6) conclusão e o que foi feito de verdade em disco
    expect(await page.locator("#done-text").textContent()).toContain("7.7.7-test");
    await shot(page, "6-conclusao");
    for (const f of p.files) expect(sha(readFileSync(join(e.dest, ...f.path.split("/")))), f.path).toBe(f.sha256);
    expect(existsSync(join(e.dest, "manifest.json"))).toBe(false);
    expect(existsSync(`${e.dest}.new`) || existsSync(`${e.dest}.old`)).toBe(false);
    expect(existsSync(join(e.shortcuts, "Desktop", "Calixto AI.lnk"))).toBe(true);
    expect(existsSync(join(e.shortcuts, "StartMenu", "Calixto AI.lnk"))).toBe(true);
    const reg = regQuery(e.reg);
    expect(reg).toContain("DisplayName");
    expect(reg).toContain(e.dest);
    expect(reg).toContain("UninstallString");
    const done = exited(app!);
    await page.click("#next"); // Concluir
    expect(await done).toBe(0);
  });

  it("desmarcar os atalhos: nenhum atalho é criado", { timeout: 120_000 }, async () => {
    const e = newEnv("sematalho");
    makePayload(e.payload, "7.7.7-test", 12);
    const page = await openWizard(e);
    killers.push(() => regDelete(e.reg));
    await page.click("#next");
    await page.locator("label:has(#accept)").click();
    await page.click("#next");
    await page.waitForSelector("#dir-status.ok");
    await page.click("#next");
    await page.locator("#o-desktop").evaluate((el) => (el as HTMLInputElement).click());
    await page.locator("#o-start").evaluate((el) => (el as HTMLInputElement).click());
    await page.click("#next");
    await page.waitForSelector('.page[data-page="done"]:not([hidden])', { timeout: 60_000 });
    expect(existsSync(join(e.shortcuts, "Desktop", "Calixto AI.lnk"))).toBe(false);
    expect(existsSync(join(e.shortcuts, "StartMenu", "Calixto AI.lnk"))).toBe(false);
    expect(existsSync(join(e.dest, "Calixto.exe"))).toBe(true);
  });

  it("atualização: detecta a versão anterior, avisa que os dados serão mantidos e troca por inteiro", { timeout: 120_000 }, async () => {
    const e = newEnv("atualiza");
    makePayload(e.payload, "8.0.0-test", 12);
    mkdirSync(join(e.dest, "resources", "app"), { recursive: true });
    writeFileSync(join(e.dest, "Calixto.exe"), "VELHO");
    writeFileSync(join(e.dest, "sobra-da-versao-velha.dll"), "x");
    writeFileSync(join(e.dest, "resources", "app", "BUILD-INFO.json"), JSON.stringify({ version: "1.2.3-test" }));
    const userData = join(e.dest, "..", "perfil-do-usuario"); // os dados vivem fora da pasta do programa
    mkdirSync(userData, { recursive: true });
    writeFileSync(join(userData, "projeto.txt"), "MEU PROJETO");
    const page = await openWizard(e);
    killers.push(() => regDelete(e.reg));
    expect(await page.locator("#existing-callout").isVisible()).toBe(true);
    expect(await page.locator("#existing-text").textContent()).toContain("1.2.3-test");
    expect((await page.locator("#next").textContent())?.trim()).toMatch(/Atualizar|Update/);
    await shot(page, "7-atualizacao");
    await page.click("#next");
    await page.locator("label:has(#accept)").click();
    await page.click("#next");
    await page.waitForSelector("#dir-status.ok");
    expect(await page.locator("#dir-status").textContent()).toContain("1.2.3-test"); // "já existe ... será atualizado"
    await page.click("#next");
    await page.click("#next");
    await page.waitForSelector('.page[data-page="done"]:not([hidden])', { timeout: 60_000 });
    expect(await page.locator("#done-text").textContent()).toMatch(/8\.0\.0-test/);
    expect(readFileSync(join(e.dest, "resources", "app", "BUILD-INFO.json"), "utf8")).toContain("8.0.0-test");
    expect(existsSync(join(e.dest, "sobra-da-versao-velha.dll"))).toBe(false);
    expect(readFileSync(join(userData, "projeto.txt"), "utf8")).toBe("MEU PROJETO"); // dados do usuário intactos
    expect(existsSync(`${e.dest}.old`)).toBe(false);
  });

  it("erros em linguagem de gente: Calixto aberto (com fechar e forçar), arquivo adulterado e pasta alheia", { timeout: 180_000 }, async () => {
    // --- Calixto aberto: executável de verdade em uso na pasta de instalação
    const e = newEnv("erros");
    makePayload(e.payload, "9.0.0-test", 12);
    mkdirSync(e.dest, { recursive: true });
    copyFileSync(process.execPath, join(e.dest, "Calixto.exe"));
    const running: ChildProcess = spawn(join(e.dest, "Calixto.exe"), ["-e", "setTimeout(()=>{}, 120000)"], { stdio: "ignore" });
    killers.push(() => running.kill());
    await new Promise((r) => setTimeout(r, 1000));
    const page = await openWizard(e);
    killers.push(() => regDelete(e.reg));
    await page.click("#next");
    await page.locator("label:has(#accept)").click();
    await page.click("#next");
    await page.waitForSelector("#dir-status");
    await page.click("#next");
    await page.click("#next");
    await page.waitForSelector("#errorbox:not([hidden])", { timeout: 30_000 });
    expect(await page.locator("#err-title").textContent()).toMatch(/Calixto AI está aberto|Calixto AI is open/);
    expect(await page.locator("#errorbox").textContent()).not.toMatch(/EBUSY|EPERM|APP_RUNNING|Error:|at \w+\./); // sem texto técnico
    await shot(page, "8-erro-app-aberto");
    // "Fechar o Calixto e continuar": o fechamento educado não funciona num programa sem janela -> continua aberto -> oferece forçar
    await page.locator("#err-actions button").first().click();
    await page.waitForFunction(() => /Forçar|Force/.test(document.querySelector("#err-actions button")?.textContent ?? ""), undefined, { timeout: 30_000 });
    await page.locator("#err-actions button").first().click(); // forçar o fechamento
    await page.waitForSelector('.page[data-page="done"]:not([hidden])', { timeout: 60_000 });
    expect(running.exitCode !== null || running.killed).toBe(true); // o programa que estava aberto foi encerrado
    expect(readFileSync(join(e.dest, "resources", "app", "BUILD-INFO.json"), "utf8")).toContain("9.0.0-test");
    await app!.close();
    app = null;

    // --- arquivo do instalador adulterado: recusa, mensagem clara e nada instalado
    const e2 = newEnv("adulterado");
    makePayload(e2.payload, "9.0.0-test", 9);
    writeFileSync(join(e2.payload, "resources", "app", "blob-0.bin"), randomBytes(3 * 1048576)); // mexeram depois do manifesto
    const p2 = await openWizard(e2);
    killers.push(() => regDelete(e2.reg));
    await p2.click("#next");
    await p2.locator("label:has(#accept)").click();
    await p2.click("#next");
    await p2.waitForSelector("#dir-status.ok");
    await p2.click("#next");
    await p2.click("#next");
    await p2.waitForSelector("#errorbox:not([hidden])", { timeout: 60_000 });
    expect(await p2.locator("#err-title").textContent()).toMatch(/corrompido|corrupted/);
    await shot(p2, "9-erro-integridade");
    expect(existsSync(join(e2.dest, "Calixto.exe"))).toBe(false);
    expect(existsSync(`${e2.dest}.new`)).toBe(false);
    await app!.close();
    app = null;

    // --- pasta que não é do Calixto: o assistente se recusa a instalar por cima
    const e3 = newEnv("alheia");
    makePayload(e3.payload, "9.0.0-test", 9);
    mkdirSync(e3.dest, { recursive: true });
    writeFileSync(join(e3.dest, "tese.docx"), "importante");
    const p3 = await openWizard(e3);
    await p3.click("#next");
    await p3.locator("label:has(#accept)").click();
    await p3.click("#next");
    await p3.waitForSelector("#dir-status.bad", { timeout: 10_000 });
    expect(await p3.locator("#dir-status").textContent()).toMatch(/outros arquivos|other files/);
    expect(await p3.locator("#next").isDisabled()).toBe(true);
    expect(readFileSync(join(e3.dest, "tese.docx"), "utf8")).toBe("importante");
  });
});
