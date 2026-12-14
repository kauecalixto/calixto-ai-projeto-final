import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { APP_DIR, createWorkspace, launch, makeUserData, removeDir, waitUntil, type Running } from "./helpers.js";
import { PATH_SEP, WIN } from "./shell-cmds.ts";

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function open(userData: string, env: Record<string, string> = {}): Promise<Running> {
  const running = await launch(userData, env);
  cleanups.push(async () => {
    try {
      await running.app.close();
    } catch {
      // já fechado pelo teste
    }
  });
  return running;
}

describe("Visão de produto: sem cara de Electron/ConPTY, zoom em porcentagem, ícone próprio", () => {
  it("sem a barra de menus padrão do Electron, com ícone PNG próprio e nenhum texto técnico à mostra", { timeout: 90_000 }, async () => {
    const userData = makeUserData();
    cleanups.push(() => removeDir(userData));
    const { app, page } = await open(userData);
    await createWorkspace(page, "Produto");

    // no macOS existe um menu mínimo (senão Cmd+C, Cmd+V e Cmd+Q não funcionam); nos outros sistemas não há menu
    expect(await app.evaluate(({ Menu }) => Menu.getApplicationMenu() === null)).toBe(process.platform !== "darwin");
    const icon = readFileSync(join(APP_DIR, "assets", "icon.png"));
    expect([...icon.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]); // assinatura PNG de verdade

    const visible = await page.evaluate(() => document.body.innerText);
    expect(visible).not.toMatch(/conpty|electron|daemon/i);
    expect(visible).not.toMatch(/\bPRO\b/);
    expect(await page.locator("#toolbar-add-terminal").getAttribute("title")).not.toMatch(/conpty|electron/i);

    // o User-Agent (visto por sites abertos nos portais) não diz Electron nem o nome do pacote
    const ua = await page.evaluate(() => navigator.userAgent);
    expect(ua).not.toMatch(/electron|calixto-ai/i);
    expect(ua).toContain("Chrome/");

    // zoom: só a porcentagem; a posição vai na dica
    expect(await page.locator("#camera").textContent()).toBe("100%");
    await page.click("[data-action=zoom-in]");
    expect(await page.locator("#camera").textContent()).toBe("125%");
    expect(await page.locator("#camera").getAttribute("title")).toMatch(/^Zoom 125% · posição /);
  });

  it("anéis de uso do Claude/Antigravity no rodapé, com detalhes nas Configurações e opção de ocultar", { timeout: 90_000 }, async () => {
    const home = mkdtempSync(join(tmpdir(), "calixto-home-"));
    cleanups.push(() => rmSync(home, { recursive: true, force: true }));
    const at = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
    const proj = join(home, ".claude", "projects", "p");
    mkdirSync(proj, { recursive: true });
    writeFileSync(join(proj, "s.jsonl"), [1, 2].map((h, i) => JSON.stringify({ timestamp: at(h), requestId: `r${i}`, message: { id: `m${i}`, usage: { input_tokens: 500, output_tokens: 500 } } })).join("\n"));
    const logs = join(home, ".gemini", "antigravity-cli", "brain", "s1", ".system_generated", "logs");
    mkdirSync(logs, { recursive: true });
    writeFileSync(join(logs, "transcript.jsonl"), "x\n");

    const userData = makeUserData();
    cleanups.push(() => removeDir(userData));
    const { page } = await open(userData, { USERPROFILE: home, HOME: home, CLAUDE_CONFIG_DIR: "" });
    await createWorkspace(page, "Uso");

    await page.waitForSelector("#usage-rings .usage-ring[data-provider=claude]", { timeout: 20_000 });
    // janela atual = pico semanal (tudo foi nas últimas 5 h): 100 %
    expect(await page.locator(".usage-ring[data-provider=claude] .usage-pct").textContent()).toBe("100%");
    expect(await page.locator(".usage-ring[data-provider=claude]").getAttribute("title")).toContain("2 mil tokens");
    expect(await page.locator(".usage-ring[data-provider=antigravity]").count()).toBe(1);
    expect(await page.locator(".usage-ring[data-provider=codex]").count()).toBe(0); // sem dados do Codex: sem anel

    await page.click(".usage-ring[data-provider=claude]"); // o anel abre o painel de detalhes
    await page.waitForSelector("#settings-modal:not([hidden])");
    const card = page.locator('.usage-card[data-provider="claude"]');
    await card.waitFor();
    expect(await card.textContent()).toContain("2 mil tokens nas últimas 5 h (2 mensagens)");
    expect(await page.locator('.usage-card[data-provider="codex"]').textContent()).toContain("não encontrado");

    await page.uncheck("#set-show-usage");
    expect(await page.locator("#usage-rings").isHidden()).toBe(true);
  });
});

describe("Restaurar as sessões dos agentes ao reabrir o app", () => {
  it("o agente volta sozinho e retoma a conversa (claude --continue); desligando a opção, não volta", { timeout: 180_000 }, async () => {
    // `claude` falso no PATH: imprime os argumentos que recebeu (o teste não pode chamar a CLI de verdade)
    const bin = mkdtempSync(join(tmpdir(), "calixto-bin-"));
    cleanups.push(() => rmSync(bin, { recursive: true, force: true }));
    if (WIN) writeFileSync(join(bin, "claude.cmd"), "@echo off\r\necho ARGS[%*]\r\n");
    else writeFileSync(join(bin, "claude"), '#!/bin/sh\necho "ARGS[$*]"\n', { mode: 0o755 });
    const env = { PATH: `${bin}${PATH_SEP}${process.env["PATH"] ?? ""}` };

    const userData = makeUserData();
    cleanups.push(() => removeDir(userData));
    const first = await open(userData, env);
    await createWorkspace(first.page, "Sessoes");
    await first.page.click("#toolbar-add-terminal");
    await first.page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    await first.page.click('.quickstart-card[data-preset="claude"]');
    await first.page.click("#terminal-modal-submit");
    const screenText = (page: Running["page"]) => page.locator(".canvas-terminal-screen").first().textContent();
    await waitUntil(async () => ((await screenText(first.page)) ?? "").includes("ARGS[]"), 30_000, "primeira execução sem argumentos");
    await first.app.close();

    // reabrir: o processo morreu junto com o app; o agente deve voltar com --continue
    const second = await open(userData, env);
    await waitUntil(async () => ((await screenText(second.page)) ?? "").includes("ARGS[--continue]"), 40_000, "agente retomado com --continue");
    await waitUntil(async () => (await second.page.locator(".toast, #toast-container").allTextContents()).join(" ").includes("1 agente retomado"), 10_000, "aviso de agente retomado");
    await second.page.click("[data-testid=open-settings]");
    await second.page.click('.settings-tab[data-settings-tab="terminal"]');
    await second.page.uncheck("#set-restore");
    await second.app.close();

    // com a opção desligada o agente NÃO volta sozinho
    const third = await open(userData, env);
    await third.page.waitForSelector(".canvas-card[data-node-kind=agent]", { timeout: 20_000 });
    await third.page.waitForTimeout(4000);
    expect(((await screenText(third.page)) ?? "").includes("ARGS[")).toBe(false);
  });
});

describe("Skills: só as que o usuário adiciona (aba Skills)", () => {
  it("começa vazia; adiciona uma pasta com SKILL.md, instala nas ferramentas escolhidas e nunca mexe em skill do usuário", { timeout: 120_000 }, async () => {
    const home = mkdtempSync(join(tmpdir(), "calixto-home-"));
    cleanups.push(() => rmSync(home, { recursive: true, force: true }));
    // uma skill do próprio usuário com o MESMO nome, no Agent Skills: não pode ser alterada
    const mine = join(home, ".agents", "skills", "revisao");
    mkdirSync(mine, { recursive: true });
    writeFileSync(join(mine, "SKILL.md"), "MINHA");
    // a pasta que o usuário vai escolher
    const src = join(mkdtempSync(join(tmpdir(), "calixto-skill-")), "revisao");
    cleanups.push(() => rmSync(join(src, ".."), { recursive: true, force: true }));
    mkdirSync(src, { recursive: true });
    writeFileSync(join(src, "SKILL.md"), "---\nname: revisao\ndescription: Revisa código\n---\n# corpo\n");

    const userData = makeUserData();
    cleanups.push(() => removeDir(userData));
    const { app, page } = await open(userData, { USERPROFILE: home, HOME: home });
    await createWorkspace(page, "Skills");
    await page.click("[data-testid=open-settings]");
    await page.click('.settings-tab[data-settings-tab="skills"]');
    await page.waitForSelector(".skills-empty"); // nenhuma skill pronta
    expect(await page.locator(".skill-card").count()).toBe(0);

    // escolher uma pasta inválida (sem SKILL.md) mostra o erro e não adiciona nada
    const empty = mkdtempSync(join(tmpdir(), "calixto-empty-"));
    cleanups.push(() => rmSync(empty, { recursive: true, force: true }));
    await app.evaluate(({ dialog }, picked) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [picked] })) as never;
    }, empty);
    await page.click("#skills-add");
    await waitUntil(async () => (await page.locator(".toast, #toast-container").allTextContents()).join(" ").includes("SKILL.md"), 10_000, "erro de pasta sem SKILL.md");
    expect(await page.locator(".skill-card").count()).toBe(0);

    await app.evaluate(({ dialog }, picked) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [picked] })) as never;
    }, src);
    await page.click("#skills-add");
    const card = page.locator('.skill-card[data-skill="revisao"]');
    await card.waitFor();
    expect(await card.textContent()).toContain("Revisa código");
    expect(await card.locator(".skill-target").count()).toBe(4);
    // no Agent Skills já existe uma skill do usuário com esse nome: bloqueado, com aviso
    expect(await card.locator('.skill-target[data-target="agents"] input').isDisabled()).toBe(true);
    expect(await card.locator('.skill-target[data-target="agents"]').textContent()).toContain("não será alterada");

    // instalar no Claude Code e no Antigravity (os dois que o usuário marcou)
    await card.locator('.skill-target[data-target="claude"] input').check();
    await waitUntil(async () => existsSync(join(home, ".claude", "skills", "revisao", "SKILL.md")), 10_000, "instalada no Claude");
    await card.locator('.skill-target[data-target="antigravity"] input').check();
    await waitUntil(async () => existsSync(join(home, ".gemini", "config", "skills", "revisao", "SKILL.md")), 10_000, "instalada no Antigravity");
    expect(existsSync(join(home, ".hermes"))).toBe(false); // o que não foi marcado não é criado
    expect(readFileSync(join(mine, "SKILL.md"), "utf8")).toBe("MINHA");

    // desmarcar remove só a cópia daquela ferramenta
    await card.locator('.skill-target[data-target="claude"] input').uncheck();
    await waitUntil(async () => !existsSync(join(home, ".claude", "skills", "revisao")), 10_000, "removida do Claude");
    expect(existsSync(join(home, ".gemini", "config", "skills", "revisao", "SKILL.md"))).toBe(true);

    // a lista é lembrada ao reabrir; remover da lista apaga as cópias que o Calixto fez (e só elas)
    await page.click("#settings-close");
    await page.click("[data-testid=open-settings]");
    await page.click('.settings-tab[data-settings-tab="skills"]');
    await card.waitFor();
    await card.locator(".skill-remove").click();
    await page.click("#confirm-modal-confirm");
    await page.waitForSelector(".skills-empty");
    expect(existsSync(join(home, ".gemini", "config", "skills", "revisao"))).toBe(false);
    expect(readFileSync(join(mine, "SKILL.md"), "utf8")).toBe("MINHA");
    expect(existsSync(join(src, "SKILL.md"))).toBe(true); // a pasta original do usuário continua lá
  });
});
