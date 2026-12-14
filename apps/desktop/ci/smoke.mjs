// Teste de fumaça do app EMPACOTADO (macOS e Linux): abre o programa, cria um projeto e um terminal de verdade, roda comandos nele,
// confere o resultado e salva capturas de tela. Uso: node ci/smoke.mjs <executável> <pasta resources/app> <pasta de saída>
// Sai com código diferente de zero se o terminal não devolver o que se espera.
import { _electron as electron } from "playwright-core";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [exe, resources, out = "ci-out"] = process.argv.slice(2);
if (!exe || !resources) throw new Error("uso: node ci/smoke.mjs <executável> <resources/app> [saída]");
mkdirSync(out, { recursive: true });
const userData = mkdtempSync(join(tmpdir(), "calixto-smoke-"));
const report = { platform: process.platform, arch: process.arch, steps: [] };
const step = (name, value) => {
  report.steps.push({ name, value });
  console.log(`- ${name}: ${typeof value === "string" ? value : JSON.stringify(value)}`);
};

let app;
let failed = false;
let mainLog = "";
try {
  app = await electron.launch({
    executablePath: exe,
    args: [resources, `--user-data-dir=${userData}`, ...(process.platform === "linux" ? ["--no-sandbox"] : [])],
    env: { ...process.env, CALIXTO_E2E: "1" },
    timeout: 90_000,
  });
  app.process().stdout?.on("data", (d) => (mainLog += d));
  app.process().stderr?.on("data", (d) => (mainLog += d));
  const page = await app.firstWindow();
  await page.waitForSelector("body[data-ready=true]", { state: "attached", timeout: 60_000 });
  step("título da janela", await page.title());
  step("janela", await page.evaluate(() => ({ janela: [innerWidth, innerHeight], tela: [screen.width, screen.height] })));
  step("ícones do sistema ligados", await page.evaluate(() => window.calixtoUnixIcons?.active ?? null));
  await page.screenshot({ path: join(out, "01-principal.png") });

  const ok = async (method, params = {}) => {
    const r = await page.evaluate(([m, p]) => window.calixto.invoke(m, p), [method, params]);
    if (!r.ok) throw new Error(`${method}: ${r.error.code} ${r.error.message}`);
    return r.result;
  };
  const ws = await ok("workspace.create", { name: "Teste do Mac" });
  await ok("appState.set", { key: "activeWorkspaceId", value: ws.id });
  await page.reload();
  await page.waitForSelector("body[data-ready=true]", { state: "attached", timeout: 60_000 });

  const term = await ok("terminal.create", { workspaceId: ws.id, shell: "powershell" });
  step("terminal criado", { shell: term.shell, pid: term.pid, estado: term.state });
  await ok("node.add", { workspaceId: ws.id, kind: "terminal", x: 40, y: 40, w: 640, h: 380, payload: { name: "Terminal", terminalId: term.id } });
  await page.reload();
  await page.waitForSelector("body[data-ready=true]", { state: "attached", timeout: 60_000 });

  await ok("terminal.write", {
    workspaceId: ws.id,
    terminalId: term.id,
    data: 'echo SMOKE-OK-$((6*7)); uname -sm; echo "shell=$0"; (sw_vers 2>/dev/null || cat /etc/os-release | head -2); which calixto; echo "CLI=$CALIXTO_CLI"\r',
  });
  let screen = "";
  for (let i = 0; i < 40 && !screen.includes("SMOKE-OK-42"); i++) {
    await new Promise((r) => setTimeout(r, 500));
    screen = (await ok("terminal.screen", { workspaceId: ws.id, terminalId: term.id })).lines.join("\n");
  }
  step("saída do terminal", screen.split("\n").filter(Boolean).slice(-8).join(" | "));
  if (!screen.includes("SMOKE-OK-42")) throw new Error("o terminal não devolveu SMOKE-OK-42");
  // o terminal quebra linhas longas: junta antes de procurar
  if (!/CLI=.*\/calixto/.test(screen.replace(/\n/g, ""))) throw new Error("CALIXTO_CLI não aponta para o lançador da CLI");
  await page.waitForTimeout(1500);
  await page.screenshot({ path: join(out, "02-terminal.png") });

  // a CLI `calixto` dentro do terminal fala com o app
  await ok("terminal.write", { workspaceId: ws.id, terminalId: term.id, data: "calixto list\r" });
  let cli = "";
  for (let i = 0; i < 40 && !/Você|You|nenhum|terminal/i.test(cli.replace(/calixto list/g, "")); i++) {
    await new Promise((r) => setTimeout(r, 500));
    cli = (await ok("terminal.screen", { workspaceId: ws.id, terminalId: term.id })).lines.join("\n");
  }
  step("calixto list", cli.split("\n").filter(Boolean).slice(-4).join(" | "));
  if (/command not found|not found: calixto/i.test(cli.replace(/\n/g, ""))) throw new Error("a CLI calixto não foi encontrada no terminal");

  await page.click("#toolbar-add-terminal");
  await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 10_000 });
  step("menu 'Executa em'", await page.locator("#terminal-env-select option").allTextContents());
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(out, "03-novo-terminal.png") });

  // fechar o app com muitos terminais vivos (nos testes de interface o fechamento travou no macOS)
  const t0 = Date.now();
  for (let i = 0; i < 23; i++) await ok("terminal.create", { workspaceId: ws.id, shell: "powershell" });
  step("24 terminais vivos, criação levou (ms)", Date.now() - t0);
} catch (error) {
  failed = true;
  step("ERRO", error instanceof Error ? error.message : String(error));
  try {
    const page = app && (await app.firstWindow());
    if (page) await page.screenshot({ path: join(out, "99-erro.png") });
  } catch {
    // sem janela para fotografar
  }
} finally {
  const closeStart = Date.now();
  let closed = "travou (>90 s)";
  try {
    await Promise.race([app?.close().then(() => (closed = `${Date.now() - closeStart} ms`)), new Promise((r) => setTimeout(r, 90_000))]);
  } catch {
    closed = `${Date.now() - closeStart} ms (já tinha fechado)`;
  }
  step("tempo para fechar o app", closed);
  if (closed.startsWith("travou")) {
    failed = true;
    try {
      app?.process().kill("SIGKILL");
    } catch {
      // já foi
    }
  }
  step("o que o processo principal escreveu (final)", mainLog.split("\n").filter(Boolean).slice(-12).join(" | "));
  writeFileSync(join(out, "smoke.json"), JSON.stringify(report, null, 2));
  rmSync(userData, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(failed ? 1 : 0);
