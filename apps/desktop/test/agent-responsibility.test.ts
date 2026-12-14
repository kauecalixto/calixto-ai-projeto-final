import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWorkspace, launch, makeUserData, removeDir, type Running } from "./helpers.js";
import { ECHO_LOOP, WIN } from "./shell-cmds.ts";

async function openNodeMenu(page: import("playwright-core").Page, selector: string) {
  await page.locator(selector).first().evaluate((el) => el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 500, clientY: 300 })));
}

// um "agente" de mentira que repete o que recebe, para provar o que chega até ele
const AVISO = "ECO>Apartirdeagora";
const screenText = (page: import("playwright-core").Page) =>
  page.locator(".canvas-terminal-screen").first().evaluate((e) => (e.textContent ?? "").replace(/\s+/g, ""));
const waitAviso = (page: import("playwright-core").Page) =>
  page.waitForFunction(
    (needle) => (document.querySelector(".canvas-terminal-screen")?.textContent ?? "").replace(/\s+/g, "").includes(needle),
    AVISO,
    { timeout: 30_000 },
  );

/**
 * O "agente" de eco, agora com um aviso de prontidão impresso só na SAÍDA (o texto digitado nunca contém o marcador
 * inteiro: 'PRON'+'TO>AGENTE'). Antes o teste dormia 5 s, que é um palpite: com a CPU ocupada o PowerShell leva mais que
 * isso só para digitar o comando (o PSReadLine redesenha a linha a cada tecla; visto na tela aos 30 s) e a responsabilidade
 * chegava antes de o laço existir. Escrever uma sonda no terminal também não serve: antes do comando inicial rodar, o
 * PowerShell a trataria como um comando próprio. Observar o marcador não injeta nada.
 */
const READY = "PRONTO>AGENTE";
const ECHO_READY = WIN ? `Write-Host ('PRON'+'TO>AGENTE'); ${ECHO_LOOP}` : `echo PRON"TO>AGENTE"; ${ECHO_LOOP}`;
const waitEchoReady = (page: import("playwright-core").Page) =>
  page.waitForFunction(
    (needle) => (document.querySelector(".canvas-terminal-screen")?.textContent ?? "").replace(/s+/g, "").includes(needle),
    READY,
    { timeout: 120_000 },
  );

describe("Criar agente pelo menu e dar nova responsabilidade", () => {
  let running: Running;
  beforeEach(async () => {
    running = await launch(makeUserData());
  });
  afterEach(async () => {
    try {
      await running.app.close();
    } finally {
      removeDir(running.userData);
    }
  });

  it("Adicionar > Agente… abre na aba do agente; Responsabilidade… no nó troca a função e o agente vivo recebe o aviso", { timeout: 240_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Equipe");

    await page.locator("#viewport").click({ button: "right", position: { x: 300, y: 250 } });
    await page.locator("#context-menu .ctx-item", { hasText: "Adicionar" }).first().hover();
    await page.locator("#context-menu .ctx-submenu .ctx-item", { hasText: "Agente…" }).click();
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    // abre direto na aba onde se escolhe a responsabilidade
    expect(await page.locator('.nt-pane[data-nt-pane="agent"]').isVisible()).toBe(true);

    await page.click("#role-new");
    await page.fill("#role-new-name", "Auditor");
    await page.fill("#role-new-prompt", "Revise o codigo.");
    await page.click("#role-new-save");
    await page.click('.nt-tab[data-nt-tab="details"]');
    await page.fill("#terminal-name-input", "Dev1");
    await page.fill("#terminal-init-cmd-input", ECHO_READY);
    await page.click("#terminal-modal-submit");
    // escolher uma responsabilidade faz do nó um agente, mesmo sem preset
    await page.waitForSelector('.canvas-card[data-kind="agent"]:has(.node-title:text-is("Dev1"))', { timeout: 15_000 });
    await waitEchoReady(page); // o laço do "agente" precisa estar lendo antes de receber a responsabilidade

    await openNodeMenu(page, ".canvas-card .node-header");
    await page.locator("#context-menu .ctx-item", { hasText: "Responsabilidade…" }).click();
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    expect(await page.locator('.nt-pane[data-nt-pane="agent"]').isVisible()).toBe(true);
    expect(await page.locator(".role-row.selected strong").textContent()).toBe("Auditor"); // mostra a atual
    await page.click("#role-new");
    await page.fill("#role-new-name", "Revisor");
    await page.fill("#role-new-prompt", "Foque em seguranca.");
    await page.click("#role-new-save");
    await page.click("#terminal-modal-submit");

    // o agente que já estava rodando recebeu a nova responsabilidade como entrada (o eco prova que chegou, com Enter)
    await waitAviso(page);
    expect(await screenText(page)).toContain('suaresponsabilidadeé"Revisor".Instruções:Foqueemseguranca.');
    // e a função nova ficou gravada no nó
    expect(await page.locator(".canvas-card").first().textContent()).toContain("Revisor");
  });

  it("um terminal comum que ganha responsabilidade vira agente; salvar sem trocar a função não repete o aviso", { timeout: 240_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Quieto");
    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    await page.fill("#terminal-name-input", "Dev2");
    await page.fill("#terminal-init-cmd-input", ECHO_READY);
    await page.click("#terminal-modal-submit");
    await page.waitForSelector('.canvas-card[data-kind="terminal"]:has(.node-title:text-is("Dev2"))', { timeout: 15_000 });
    await waitEchoReady(page);

    await openNodeMenu(page, ".canvas-card .node-header");
    await page.locator("#context-menu .ctx-item", { hasText: "Responsabilidade…" }).click();
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    await page.click("#role-new");
    await page.fill("#role-new-name", "Fixa");
    await page.fill("#role-new-prompt", "x");
    await page.click("#role-new-save");
    await page.click("#terminal-modal-submit");
    await waitAviso(page);

    // reabrir e salvar sem mudar nada: não repete o aviso
    const before = (await screenText(page)).split(AVISO).length;
    await openNodeMenu(page, ".canvas-card .node-header");
    await page.locator("#context-menu .ctx-item", { hasText: "Editar…" }).click();
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    await page.click("#terminal-modal-submit");
    await page.waitForTimeout(4000);
    expect((await screenText(page)).split(AVISO).length).toBe(before);
  });
});
