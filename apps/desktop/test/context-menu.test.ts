import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWorkspace, invoke, launch, waitUntil, makeUserData, removeDir, type Running, withTerminalDump } from "./helpers.js";
import { WHERE_AM_I } from "./shell-cmds.ts";

/** Abre o menu de contexto de um nó mesmo que ele esteja fora da área visível. */
async function openNodeMenu(page: import("playwright-core").Page, selector: string) {
  await page.locator(selector).first().evaluate((el) => el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 500, clientY: 300 })));
}

describe("Menu de contexto", () => {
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

  it("Adicionar > Terminal > Shell cria terminal; Duplicar abre outro processo; Bloquear impede apagar", { timeout: 60_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Ctx");

    // Canvas vazio: Adicionar, Colar (desabilitado), sem entrada de "agente pronto".
    await page.locator("#viewport").click({ button: "right", position: { x: 300, y: 250 } });
    const labels = await page.locator("#context-menu > .ctx-sub-wrap > .ctx-item").allTextContents();
    expect(labels.some((l) => l.includes("Adicionar"))).toBe(true);
    expect(labels.some((l) => l.includes("Agente"))).toBe(false);
    expect(await page.locator("#context-menu .ctx-item", { hasText: "Colar" }).first().isDisabled()).toBe(true);

    await page.locator("#context-menu .ctx-item", { hasText: "Adicionar" }).first().hover();
    await page.locator("#context-menu .ctx-submenu > .ctx-sub-wrap > .ctx-item.has-sub").first().hover();
    await page.locator("#context-menu .ctx-submenu .ctx-submenu .ctx-item", { hasText: "Shell" }).click();
    await page.waitForSelector(".canvas-card[data-node-kind=terminal]", { timeout: 10_000 });
    expect(await page.locator(".canvas-card[data-node-kind=terminal]").count()).toBe(1);

    // Duplicar: o clone ganha o próprio terminal (antes dividia o mesmo processo).
    await openNodeMenu(page, ".canvas-card[data-node-kind=terminal] .node-header");
    await page.locator("#context-menu .ctx-item", { hasText: "Duplicar" }).click();
    await page.waitForFunction(() => document.querySelectorAll(".canvas-card[data-node-kind=terminal]").length === 2, null, { timeout: 10_000 });
    const termIds = await page.$$eval(".canvas-card[data-node-kind=terminal] .canvas-terminal-screen", (els) => els.map((e) => (e as HTMLElement).dataset.terminalId));
    expect(new Set(termIds).size).toBe(2);

    // Bloquear: "Apagar" fica desabilitado.
    await openNodeMenu(page, ".canvas-card[data-node-kind=terminal] .node-header");
    await page.locator("#context-menu .ctx-item", { hasText: "Bloquear" }).click();
    await page.waitForSelector(".canvas-card.locked", { timeout: 5000 });
    await openNodeMenu(page, ".canvas-card.locked .node-header");
    expect(await page.locator("#context-menu .ctx-item", { hasText: "Apagar" }).isDisabled()).toBe(true);
  });

  it("Editar… reabre o modal preenchido e salva nome, cor e monitoramento no nó", { timeout: 60_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Edit");
    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    await page.fill("#terminal-name-input", "Original");
    await page.click("#terminal-modal-submit");
    await page.waitForSelector(".canvas-card[data-node-kind=terminal]", { timeout: 10_000 });

    await openNodeMenu(page, ".canvas-card[data-node-kind=terminal] .node-header");
    await page.locator("#context-menu .ctx-item", { hasText: "Editar…" }).click();
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 5000 });
    expect(await page.textContent("#terminal-modal-title")).toBe("Editar Terminal");
    expect(await page.textContent("#terminal-modal-submit")).toBe("Salvar");
    expect(await page.inputValue("#terminal-name-input")).toBe("Original");
    expect(await page.locator("#quickstart-grid").isVisible()).toBe(false);

    await page.fill("#terminal-name-input", "Renomeado");
    await page.check("#terminal-monitor-checkbox");
    await page.click('.nt-tab[data-nt-tab="look"]');
    await page.click('.swatch[data-color="#30d158"]');
    await page.click("#terminal-modal-submit");
    await page.waitForSelector("#terminal-create-modal", { state: "hidden", timeout: 5000 });

    const card = page.locator(".canvas-card[data-node-kind=terminal]");
    expect(await card.locator(".node-title").first().textContent()).toBe("Renomeado");
    expect(await card.evaluate((el) => (el as HTMLElement).style.getPropertyValue("--node-accent"))).toBe("#30d158");

    // Reabrir mostra o que foi salvo, e "Novo Terminal" volta ao modo de criação.
    await openNodeMenu(page, ".canvas-card[data-node-kind=terminal] .node-header");
    await page.locator("#context-menu .ctx-item", { hasText: "Editar…" }).click();
    expect(await page.isChecked("#terminal-monitor-checkbox")).toBe(true);
    await page.click("#terminal-modal-cancel");
    await page.click("#toolbar-add-terminal");
    expect(await page.textContent("#terminal-modal-title")).toBe("Novo Terminal");
  });

  it("Arranjos: criar da seleção, ver no painel, adicionar num workspace novo (com conexão) e apagar", { timeout: 90_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Origem");
    for (const name of ["Alfa", "Beta"]) {
      await page.click("#toolbar-add-terminal");
      await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
      await page.fill("#terminal-name-input", name);
      await page.click("#terminal-modal-submit");
      await page.waitForFunction((n) => [...document.querySelectorAll(".canvas-card[data-node-kind=terminal] .node-title")].some((e) => e.textContent === n), name, { timeout: 10_000 });
    }
    // liga Alfa -> Beta (mesmo caminho do wires.test.ts)
    const wsId = await page.evaluate(() => (window as any).__currentWorkspaceId as string);
    const listed = await invoke(page, "node.list", { workspaceId: wsId });
    const nodes: Array<{ id: string; payload: any }> = listed.ok ? listed.result : [];
    const alfa = nodes.find((n) => n.payload?.name === "Alfa")!;
    const beta = nodes.find((n) => n.payload?.name === "Beta")!;
    await invoke(page, "connection.create", { workspaceId: wsId, from: alfa.id, to: beta.id, kind: "comm" });
    await page.evaluate(() => (window as any).__reloadCanvas());
    await page.waitForSelector("#connections-svg path.connection-wire", { state: "attached" });

    // sem seleção, "Criar Nova…" fica desabilitado
    await page.locator("#viewport").click({ button: "right", position: { x: 120, y: 120 } });
    await page.locator("#context-menu .ctx-item", { hasText: "Arranjos" }).first().hover();
    expect(await page.locator("#context-menu .ctx-item", { hasText: "Criar Nova…" }).isDisabled()).toBe(true);
    await page.keyboard.press("Escape");
    await page.mouse.click(5, 5);

    // seleciona tudo e cria
    await page.locator("#viewport").click({ button: "right", position: { x: 120, y: 120 } });
    await page.locator("#context-menu .ctx-item", { hasText: "Selecionar Tudo" }).click();
    await page.locator("#viewport").click({ button: "right", position: { x: 120, y: 120 } });
    await page.locator("#context-menu .ctx-item", { hasText: "Arranjos" }).first().hover();
    await page.locator("#context-menu .ctx-item", { hasText: "Criar Nova…" }).click();
    await page.fill("#pt-name-input", "Dupla");
    await page.click("#pt-name-save");

    await page.click("#btn-partituras");
    await page.waitForSelector(".pt-row", { timeout: 5000 });
    expect(await page.locator(".pt-row strong").textContent()).toBe("Dupla");
    expect(await page.locator(".pt-row small").textContent()).toContain("2 elemento(s)");
    expect(await page.locator(".pt-row small").textContent()).toContain("1 conexão");

    // outro workspace: adiciona e confere nós + fio
    await createWorkspace(page, "Destino");
    await page.click("#btn-partituras");
    await page.waitForSelector(".pt-row", { timeout: 5000 });
    await page.click(".pt-add");
    await page.waitForFunction(() => document.querySelectorAll(".canvas-card[data-node-kind=terminal]").length === 2, null, { timeout: 20_000 });
    const titles = await page.locator(".canvas-card[data-node-kind=terminal] .node-title").allTextContents();
    expect(titles.sort()).toEqual(["Alfa", "Beta"]);
    await page.waitForSelector("#connections-svg path.connection-wire", { state: "attached", timeout: 8000 });

    await page.click(".pt-del");
    await page.waitForSelector(".pt-row", { state: "detached", timeout: 5000 });
    expect(await page.locator("#pt-empty").isVisible()).toBe(true);
  });

  it("Arranjo exportado vira arquivo e pode ser importada de volta; arquivo inválido é recusado", { timeout: 60_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Arquivo");
    await page.click("[data-testid=add-note]");
    await page.waitForSelector(".canvas-card[data-node-kind=note]", { timeout: 8000 });
    await page.locator("#viewport").click({ button: "right", position: { x: 120, y: 120 } });
    await page.locator("#context-menu .ctx-item", { hasText: "Selecionar Tudo" }).click();
    await page.locator("#viewport").click({ button: "right", position: { x: 120, y: 120 } });
    await page.locator("#context-menu .ctx-item", { hasText: "Arranjos" }).first().hover();
    await page.locator("#context-menu .ctx-item", { hasText: "Criar Nova…" }).click();
    await page.fill("#pt-name-input", "Para compartilhar");
    await page.click("#pt-name-save");
    await page.click("#btn-partituras");
    await page.waitForSelector(".pt-row", { timeout: 5000 });

    // Electron mostraria o "Salvar como" nativo; o teste define o destino no processo principal.
    const { mkdtempSync, existsSync, readFileSync, writeFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const dir = mkdtempSync(join(tmpdir(), "calixto-pt-"));
    const path = join(dir, "saida.arranjo.json");
    let suggested = "";
    await running.app.evaluate(({ session }, target) => {
      session.defaultSession.once("will-download", (_e, item) => {
        (globalThis as any).__ptSuggested = item.getFilename();
        item.setSavePath(target);
      });
    }, path);
    await page.click(".pt-export");
    await waitUntil(async () => existsSync(path), 40_000, "arquivo do arranjo exportado");
    suggested = await running.app.evaluate(() => (globalThis as any).__ptSuggested as string);
    expect(suggested).toBe("Para_compartilhar.arranjo.json");
    const body = JSON.parse(readFileSync(path, "utf8"));
    expect(body).toMatchObject({ format: "calixto.arranjo", version: 1, name: "Para compartilhar" });
    expect(body.data.nodes).toHaveLength(1);

    await page.evaluate(() => {
      const seen: string[] = ((window as any).__toastLog = []);
      new MutationObserver((muts) => {
        for (const m of muts) for (const n of m.addedNodes) if (n instanceof HTMLElement && n.classList.contains("toast")) seen.push(n.textContent ?? "");
      }).observe(document.body, { childList: true, subtree: true });
      document.getElementById("pt-import-file")!.addEventListener("change", () => seen.push("[evento change recebido]"), { capture: true });
    });
    await page.setInputFiles("#pt-import-file", path);
    try {
      await page.waitForFunction(() => document.querySelectorAll(".pt-row").length === 2, null, { timeout: 8000 });
    } catch (err) {
      // diagnóstico: o que a tela mostrava e o que o daemon guardou
      const listed = await invoke(page, "partitura.list");
      const toasts = await page.evaluate(() => (window as any).__toastLog as string[]);
      throw new Error(`import não gerou a 2ª linha: linhas=${await page.locator(".pt-row").count()} daemon=${listed.ok ? listed.result.length : "erro"} toasts=${JSON.stringify(toasts)} arquivo=${readFileSync(path, "utf8").length}B :: ${(err as Error).message.split(/\r?\n/)[0]}`);
    }

    // arquivo que não é arranjo: recusado, nada novo na lista
    const bad = join(dir, "ruim.json");
    writeFileSync(bad, JSON.stringify({ format: "outra-coisa", name: "x", data: {} }));
    await page.setInputFiles("#pt-import-file", bad);
    await page.waitForTimeout(800);
    expect(await page.locator(".pt-row").count()).toBe(2);
  });

  it("Adicionar arranjo que roda comando pede confirmação antes de abrir o terminal", { timeout: 60_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Confirma");
    const made = await invoke(page, "partitura.create", {
      name: "Com comando",
      data: { nodes: [{ kind: "terminal", x: 0, y: 0, w: 640, h: 420, payload: { name: "Roda", shell: "powershell", command: "echo OLA_PARTITURA" } }], connections: [] },
    });
    expect(made.ok).toBe(true);
    await page.click("#btn-partituras");
    await page.waitForSelector(".pt-row", { timeout: 5000 });

    await page.click(".pt-add");
    await page.waitForSelector("#confirm-modal:not([hidden])", { timeout: 5000 });
    expect(await page.textContent("#confirm-modal-desc")).toContain("echo OLA_PARTITURA");
    expect(await page.textContent("#confirm-modal-confirm")).toBe("Adicionar e executar");
    await page.click("#confirm-modal-cancel");
    await page.waitForTimeout(500);
    expect(await page.locator(".canvas-card[data-node-kind=terminal]").count()).toBe(0);

    await page.click(".pt-add");
    await page.click("#confirm-modal-confirm");
    await page.waitForSelector(".canvas-card[data-node-kind=terminal]", { timeout: 15_000 });
    expect(await page.locator(".canvas-card[data-node-kind=terminal] .node-title").first().textContent()).toBe("Roda");
  });

  it("Desfocar, Descarregar/Recarregar, tema personalizado e padrões para novos elementos", { timeout: 90_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Estados");
    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    await page.fill("#terminal-name-input", "Estado");
    await page.click('.nt-tab[data-nt-tab="look"]');
    await page.click('.theme-card[data-theme="custom"]');
    expect(await page.locator("#theme-custom-row").isVisible()).toBe(true);
    await page.fill("#theme-custom-bg", "#112233");
    await page.click('.swatch[data-color="#bf5af2"]');
    await page.click("#terminal-modal-submit");
    await page.waitForSelector(".canvas-card[data-node-kind=terminal]", { timeout: 10_000 });
    const card = page.locator(".canvas-card[data-node-kind=terminal]");

    // Desfocar / Focar
    await openNodeMenu(page, ".canvas-card[data-node-kind=terminal] .node-header");
    await page.locator("#context-menu .ctx-item", { hasText: "Desfocar" }).click();
    await page.waitForSelector(".canvas-card.blurred", { timeout: 5000 });
    await openNodeMenu(page, ".canvas-card[data-node-kind=terminal] .node-header");
    expect(await page.locator("#context-menu .ctx-item", { hasText: "Focar" }).count()).toBeGreaterThan(0);
    await page.locator("#context-menu .ctx-item", { hasText: /Focar$/ }).click();
    await page.waitForFunction(() => !document.querySelector(".canvas-card.blurred"), null, { timeout: 5000 });

    // Descarregar: processo some, nó e véu ficam; Recarregar abre outro processo
    const before = await card.locator(".canvas-terminal-screen").first().getAttribute("data-terminal-id");
    await openNodeMenu(page, ".canvas-card[data-node-kind=terminal] .node-header");
    await page.locator("#context-menu .ctx-item", { hasText: "Descarregar" }).click();
    await page.waitForSelector(".canvas-card.unloaded .node-unloaded", { timeout: 8000 });
    await openNodeMenu(page, ".canvas-card[data-node-kind=terminal] .node-header");
    expect(await page.locator("#context-menu .ctx-item", { hasText: "Descarregar" }).isDisabled()).toBe(true);
    await page.keyboard.press("Escape");
    await page.mouse.click(5, 5);
    await page.click(".node-unloaded-btn");
    await page.waitForFunction(() => !document.querySelector(".canvas-card.unloaded"), null, { timeout: 15_000 });
    const after = await card.locator(".canvas-terminal-screen").first().getAttribute("data-terminal-id");
    expect(after).toBeTruthy();
    expect(after).not.toBe(before);

    // Padrões para novos elementos: o próximo "Novo Terminal" nasce com a cor/tema deste
    await openNodeMenu(page, ".canvas-card[data-node-kind=terminal] .node-header");
    await page.locator("#context-menu .ctx-item", { hasText: "Padrões para Novos Elementos" }).hover();
    await page.locator("#context-menu .ctx-item", { hasText: "Usar a aparência deste elemento" }).click();
    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    await page.click('.nt-tab[data-nt-tab="look"]');
    expect(await page.inputValue("#terminal-color-input")).toBe("#bf5af2");
    expect(await page.locator('.theme-card[data-theme="custom"].active').count()).toBe(1);
    expect(await page.inputValue("#theme-custom-bg")).toBe("#112233");
  });

  it("Modo Chat: configurações na Aparência, iniciar no chat, enviar mensagem e alternar para Terminal", { timeout: 90_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Chat");
    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    await page.fill("#terminal-name-input", "Conversa");
    await page.click('.nt-tab[data-nt-tab="look"]');
    await page.click('#look-seg [data-look="chat"]');
    expect(await page.locator("#look-chat").isVisible()).toBe(true);
    expect(await page.locator("#look-terminal").isVisible()).toBe(false);
    await page.check("#chat-start");
    await page.selectOption("#chat-font", "Consolas");
    await page.fill("#chat-size", "16");
    expect(await page.locator("#chat-preview").evaluate((el) => getComputedStyle(el).fontSize)).toBe("16px");
    await page.click("#terminal-modal-submit");
    await page.waitForSelector(".canvas-card.chat-mode", { timeout: 10_000 });

    const card = page.locator(".canvas-card.chat-mode");
    expect(await card.locator(".chat-transcript").evaluate((el) => getComputedStyle(el).fontSize)).toBe("16px");
    expect(await card.locator(".node-chat").isVisible()).toBe(true);
    expect(await card.locator(".canvas-terminal-input-bar").isVisible()).toBe(false);

    // a mensagem vai ao terminal e a resposta aparece na transcrição
    await card.locator(".chat-input").fill("echo OLA_DO_CHAT");
    await card.locator(".chat-input").press("Enter");
    await page.waitForFunction(() => /OLA_DO_CHAT\s*[\r\n]+\s*OLA_DO_CHAT/.test(document.querySelector(".chat-transcript")?.textContent ?? "") || (document.querySelector(".chat-transcript")?.textContent ?? "").split("OLA_DO_CHAT").length > 2, null, { timeout: 15_000 });

    // volta para o Terminal pelo menu
    await openNodeMenu(page, ".canvas-card[data-node-kind=terminal] .node-header");
    await page.locator("#context-menu .ctx-item", { hasText: "Mostrar como Terminal" }).click();
    await page.waitForFunction(() => !document.querySelector(".canvas-card.chat-mode"), null, { timeout: 5000 });
    await openNodeMenu(page, ".canvas-card[data-node-kind=terminal] .node-header");
    expect(await page.locator("#context-menu .ctx-item", { hasText: "Mostrar como Chat" }).count()).toBeGreaterThan(0);
  });

  it("Procurar… usa o seletor nativo de pasta: preenche o diretório e o terminal abre nele", { timeout: 60_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Pasta");
    const { mkdtempSync, realpathSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "calixto-cwd-")));

    // o diálogo nativo não dá para clicar no teste: o processo principal devolve a pasta escolhida
    await running.app.evaluate(({ dialog }, picked) => {
      (globalThis as any).__pickStart = null;
      dialog.showOpenDialog = (async (_w: unknown, opts: { defaultPath?: string }) => {
        (globalThis as any).__pickStart = opts?.defaultPath ?? null;
        return { canceled: false, filePaths: [picked] };
      }) as never;
    }, dir);

    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    await page.fill("#terminal-name-input", "NaPasta");
    await page.fill("#terminal-cwd-input", tmpdir());
    await page.click("#terminal-cwd-browse");
    await page.waitForFunction((d) => (document.querySelector("#terminal-cwd-input") as HTMLInputElement).value === d, dir, { timeout: 5000 });
    expect(await running.app.evaluate(() => (globalThis as any).__pickStart as string)).toBe(tmpdir());

    await page.fill("#terminal-init-cmd-input", WHERE_AM_I);
    await page.click("#terminal-modal-submit");
    await page.waitForSelector(".canvas-card[data-node-kind=terminal]", { timeout: 10_000 });
    await withTerminalDump(page, () => page.waitForFunction((d) => (document.querySelector(".canvas-terminal-screen")?.textContent ?? "").includes(d), dir, { timeout: 20_000 }));

    // cancelar o seletor não apaga o que já estava no campo
    await running.app.evaluate(({ dialog }) => {
      dialog.showOpenDialog = (async () => ({ canceled: true, filePaths: [] })) as never;
    });
    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    await page.fill("#terminal-cwd-input", "C:\ficaaqui");
    await page.click("#terminal-cwd-browse");
    await page.waitForTimeout(500);
    expect(await page.inputValue("#terminal-cwd-input")).toBe("C:\ficaaqui");
  });

  it("Chat de agente: balões, resposta vinda de agent.ask, histórico guardado e botão Tela", { timeout: 120_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "ChatAgente");
    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    await page.click('.quickstart-card[data-preset="claude"]');
    await page.fill("#terminal-name-input", "Conversador");
    await page.fill("#terminal-init-cmd-input", ""); // sem rodar a CLI real: o "agente" é só um PowerShell
    await page.click('.nt-tab[data-nt-tab="look"]');
    await page.click('#look-seg [data-look="chat"]');
    await page.check("#chat-start");
    await page.click("#terminal-modal-submit");
    await page.waitForSelector(".canvas-card[data-node-kind=agent].chat-mode .chat-structured", { timeout: 15_000 });

    const card = page.locator(".canvas-card[data-node-kind=agent]");
    expect(await card.locator(".chat-empty").count()).toBe(1);
    // com o xterm invisível ele mantém o tamanho real: senão o processo ficaria com poucas colunas e quebraria a saída
    const wrapBox = await card.locator(".canvas-terminal-xterm-wrap").boundingBox();
    expect(wrapBox!.width).toBeGreaterThan(300);
    expect(wrapBox!.height).toBeGreaterThan(150);
    expect(await card.locator(".canvas-terminal-xterm-wrap").evaluate((el) => getComputedStyle(el).visibility)).toBe("hidden");
    await card.locator(".chat-input").fill("echo PONG_ESTRUTURADO_77");
    await card.locator(".chat-input").press("Enter");
    await card.locator(".chat-user", { hasText: "PONG_ESTRUTURADO_77" }).waitFor({ timeout: 5000 });
    await page.waitForFunction(
      () => [...document.querySelectorAll(".chat-agent")].some((b) => (b.textContent ?? "").includes("PONG_ESTRUTURADO_77") && !b.classList.contains("chat-waiting")),
      null,
      { timeout: 60_000 },
    );
    expect(await card.locator(".chat-empty").count()).toBe(0);

    // o histórico sobrevive a redesenhar o nó (renderNodes recria o painel a partir do payload)
    await openNodeMenu(page, ".canvas-card[data-node-kind=agent] .node-header");
    await page.locator("#context-menu .ctx-item", { hasText: "Desfocar" }).click();
    await page.waitForSelector(".canvas-card.blurred", { timeout: 5000 });
    expect(await page.locator(".chat-user").count()).toBe(1);
    expect(await page.locator(".chat-agent").count()).toBeGreaterThan(0);

    await openNodeMenu(page, ".canvas-card[data-node-kind=agent] .node-header");
    await page.locator("#context-menu .ctx-item", { hasText: /Focar$/ }).click();
    await page.waitForFunction(() => !document.querySelector(".canvas-card.blurred"), null, { timeout: 5000 });

    // Tela mostra o terminal ao vivo
    await page.locator(".chat-screen-btn").click();
    await page.waitForFunction(() => (document.querySelector(".chat-transcript")?.textContent ?? "").includes("PONG_ESTRUTURADO_77"), null, { timeout: 15_000 });
    expect(await page.locator(".chat-screen-btn").textContent()).toBe("Conversa");
  });

  it("limpeza da resposta do Chat: tira eco, status e prompt da TUI e mantém a resposta", { timeout: 60_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Limpa");
    const clean = (raw: string, prompt: string) => page.evaluate(([r, p]) => (window as any).__cleanAgentReply(r, p), [raw, prompt] as const);
    const NL = String.fromCharCode(10);
    // saída real vista no Claude Code
    const claude = ["❯ Responda apenas com a palavra PONG-5521 e nada mais.", "● PONG-5521", "✻ Churned for 1s · done 16:45", "❯"].join(NL);
    expect(await clean(claude, "Responda apenas com a palavra PONG-5521 e nada mais.")).toBe("PONG-5521");
    // resposta de várias linhas e blocos continuam inteiros
    const longo = ["❯ liste duas cores", "● 1. azul", "  2. verde", "", "", "", "Fim.", "────────────────", "⏵⏵ auto mode on (shift+tab to cycle)"].join(NL);
    expect(await clean(longo, "liste duas cores")).toBe(["1. azul", "  2. verde", "", "Fim."].join(NL));
    // se tudo parecer interface, devolve o texto original em vez de um balão vazio
    expect(await clean("❯", "oi")).toBe("❯");
    // saída de shell comum não perde nada
    expect(await clean("PS C:\Users\kaues> echo oi" + NL + "oi", "echo oi")).toBe("PS C:\Users\kaues> echo oi" + NL + "oi");
  });

  it("avisos (toasts) aparecem de verdade na tela e somem sozinhos", { timeout: 60_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Avisos");
    await page.click("[data-testid=add-note]");
    await page.waitForSelector(".canvas-card[data-node-kind=note]", { timeout: 8000 });
    await openNodeMenu(page, ".canvas-card[data-node-kind=note] .node-header");
    await page.locator("#context-menu .ctx-item", { hasText: "Copiar Elemento" }).click();
    const toast = page.locator(".toast", { hasText: "Elemento copiado" });
    await toast.waitFor({ state: "visible", timeout: 5000 });
    expect(await page.locator("#toast-container").evaluate((el) => getComputedStyle(el).position)).toBe("fixed");
    const box = await toast.boundingBox();
    expect(box!.width).toBeGreaterThan(80);
    await toast.waitFor({ state: "detached", timeout: 8000 });
  });
});
