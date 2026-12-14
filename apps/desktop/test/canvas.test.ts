import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWorkspace, launch, makeUserData, removeDir, type Running } from "./helpers.js";

describe("Canvas Interativo e Agentes (AC-002.* e Etapa B)", () => {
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

  it("renderiza nós no canvas e permite criar agentes e conexões Bézier", { timeout: 30_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Canvas Workspace");

    // 1. Criar uma nota clicando no botão da toolbar
    await page.click("[data-testid=add-note]");
    await page.waitForSelector(".canvas-card[data-node-kind=note]", { timeout: 8000 });

    const noteCount = await page.locator(".canvas-card[data-node-kind=note]").count();
    expect(noteCount).toBe(1);

    // 2. Abrir modal de novo agente e criar agente
    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 5000 });
    await page.click('.quickstart-card[data-preset="claude"]');

    await page.fill("#terminal-name-input", "Security Guard");
    await page.click(".nt-tab[data-nt-tab=agent]");
    // Nada vem pronto: o usuário cria a responsabilidade (ela já fica selecionada ao salvar)
    await page.click("#role-new");
    await page.fill("#role-new-name", "Revisor de Código");
    await page.fill("#role-new-prompt", "Revise o código procurando regressões.");
    await page.click("#role-new-save");
    await page.waitForSelector(".role-row.selected", { timeout: 5000 });
    await page.click("#terminal-modal-submit");

    // O modal deve fechar e o nó do agente deve ser renderizado
    await page.waitForSelector("#terminal-create-modal", { state: "hidden", timeout: 5000 });
    await page.waitForSelector(".canvas-card[data-node-kind=agent]", { timeout: 8000 });

    const agentCard = page.locator(".canvas-card[data-node-kind=agent]");
    expect(await agentCard.count()).toBe(1);
    expect(await agentCard.locator(".node-title").textContent()).toContain("Security Guard");
    expect(await agentCard.locator(".agent-role-badge").textContent()).toBe("Revisor de Código");

    // 3. Verificar que existem 2 nós no total no contador do canvas
    const nodeCountText = await page.locator("#node-count").textContent();
    expect(nodeCountText).toContain("2 nó(s)");

    // 4. Conectar os dois nós via API do canvas e verificar a curva Bézier no SVG
    const nodes = await page.evaluate(() => {
      const cards = Array.from(document.querySelectorAll<HTMLElement>(".canvas-card"));
      return cards.map((c) => c.dataset.id!);
    });
    expect(nodes.length).toBe(2);

    await page.evaluate(async ([from, to]) => {
      const api = (window as any).calixto;
      const ws = (window as any).__currentWorkspaceId;
      const res = await api.invoke("connection.create", {
        workspaceId: ws,
        from,
        to,
        kind: "comm",
        directed: true,
      });
      if (!res.ok) throw new Error(JSON.stringify(res.error));
      await (window as any).__reloadCanvas?.();
    }, [nodes[0], nodes[1]]);

    // Aguarda o path ser desenhado no SVG
    await page.waitForSelector("#connections-svg path.connection-wire", { state: "attached", timeout: 5000 });
    const wireCount = await page.locator("#connections-svg path.connection-wire").count();
    expect(wireCount).toBeGreaterThanOrEqual(1);

    const wireD = await page.locator("#connections-svg path.connection-wire").first().getAttribute("d");
    expect(wireD).toContain("M ");
    expect(wireD).toContain(" C "); // Curva Bézier cúbica
  });

  it("permite arrastar nó e persiste nova posição", { timeout: 30_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Drag Workspace");

    // Adiciona nota
    await page.click("[data-testid=add-note]");
    await page.waitForSelector(".canvas-card", { timeout: 8000 });

    const card = page.locator(".canvas-card").first();
    const initialPos = await card.evaluate((el) => ({ left: el.style.left, top: el.style.top }));

    // Faz drag do header do card
    const header = card.locator(".node-header");
    const box = await header.boundingBox();
    expect(box).toBeTruthy();

    if (box) {
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 100, box.y + box.height / 2 + 80, { steps: 5 });
      await page.mouse.up();
    }

    // Aguarda o término da transição / persistência
    await page.waitForTimeout(600);

    const newPos = await card.evaluate((el) => ({ left: el.style.left, top: el.style.top }));
    expect(newPos.left).not.toBe(initialPos.left);
  });

  it("cria terminal interativo no canvas, executa comando e encerra/apaga sem erro", { timeout: 30_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Canvas Terminal Test");

    // 1. Criar terminal pelo botão do canvas dock
    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 6000 });
    await page.waitForSelector(".quickstart-card", { timeout: 10_000 });
    await page.click("#terminal-modal-submit");
    await page.waitForSelector("#terminal-create-modal", { state: "hidden", timeout: 6000 });
    await page.waitForSelector(".canvas-card[data-node-kind=terminal]", { timeout: 10_000 });

    const termCard = page.locator(".canvas-card[data-node-kind=terminal]");
    expect(await termCard.count()).toBe(1);

    // 2. Verificar que o card tem tela interativa e input de comandos
    const screen = termCard.locator(".canvas-terminal-screen");
    expect(await screen.count()).toBe(1);

    const input = termCard.locator(".canvas-terminal-input");
    expect(await input.count()).toBe(1);

    // 3. Enviar um comando pelo input do próprio card do canvas
    await input.fill("echo CANVAS_TERMINAL_ONLINE");
    await termCard.locator(".canvas-terminal-send-btn").click();

    // Aguarda o output aparecer na tela do card do canvas
    await page.waitForFunction(
      () => {
        const pre = document.querySelector(".canvas-terminal-screen");
        return pre && pre.textContent && pre.textContent.includes("CANVAS_TERMINAL_ONLINE");
      },
      { timeout: 8000 },
    );

    // 4. Apagar o terminal do canvas clicando no botão "×" do card
    const delBtn = termCard.locator(".node-btn");
    await delBtn.click();

    // O card do canvas deve desaparecer
    await page.waitForSelector(".canvas-card[data-node-kind=terminal]", { state: "detached", timeout: 5000 });
    expect(await page.locator(".canvas-card[data-node-kind=terminal]").count()).toBe(0);

    // O status deve confirmar sucesso (sem erros!)
    const statusText = await page.locator("#status").textContent();
    expect(statusText).not.toContain("erro");

    // O select de terminais deve estar vazio ou indicar nenhum terminal
    const selectOptions = await page.locator("#terminal-select option").allTextContents();
    expect(selectOptions.some((opt) => opt.includes("Nenhum terminal"))).toBe(true);
  });

  it("conecta nós interativamente pelas âncoras no canvas", { timeout: 30_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Connect Anchor Test");

    // Cria duas notas no canvas
    await page.click("[data-testid=add-note]");
    await page.waitForTimeout(300);
    await page.click("[data-testid=add-note]");
    await page.waitForTimeout(300);

    const cards = page.locator(".canvas-card");
    expect(await cards.count()).toBe(2);

    const anchorOut1 = cards.first().locator(".node-anchor-out");
    await anchorOut1.click();

    const anchorIn2 = cards.last().locator(".node-anchor-in");
    await anchorIn2.click();

    // Deve conectar e desenhar o wire SVG
    await page.waitForSelector("#connections-svg path.connection-wire", { state: "attached", timeout: 5000 });
    const wireCount = await page.locator("#connections-svg path.connection-wire").count();
    expect(wireCount).toBe(1);

    const statusText = await page.locator("#status").textContent();
    expect(statusText).toContain("conectado com sucesso");
  });

  it("cria agente com terminal ConPTY interativo, testa traffic lights e remove sem erro", { timeout: 30_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Agent Terminal Test");

    // 1. Criar novo agente pelo modal com preset moderno
    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 5000 });
    await page.click('.quickstart-card[data-preset="claude"]');

    await page.fill("#terminal-name-input", "Claude Architect");
    // Sem comando: o preset "claude" abriria a CLI real e o teste digita num shell comum.
    await page.fill("#terminal-init-cmd-input", "");
    await page.click(".nt-tab[data-nt-tab=agent]");
    await page.click("#terminal-modal-submit");

    await page.waitForSelector(".canvas-card[data-node-kind=agent]", { timeout: 8000 });
    const agentCard = page.locator(".canvas-card[data-node-kind=agent]");
    expect(await agentCard.count()).toBe(1);

    // 2. O card do agente deve ter traffic lights no header
    const dotClose = agentCard.locator(".traffic-dot.close");
    const dotMin = agentCard.locator(".traffic-dot.minimize");
    expect(await dotClose.count()).toBe(1);
    expect(await dotMin.count()).toBe(1);

    // 3. Testar botão amarelo (minimizar / dobrar card)
    await dotMin.click();
    expect(await agentCard.evaluate((el) => el.classList.contains("folded"))).toBe(true);
    await dotMin.click();
    expect(await agentCard.evaluate((el) => el.classList.contains("folded"))).toBe(false);

    // 4. O card do agente deve possuir terminal ConPTY interativo
    const screen = agentCard.locator(".canvas-terminal-screen");
    const input = agentCard.locator(".canvas-terminal-input");
    expect(await screen.count()).toBe(1);
    expect(await input.count()).toBe(1);

    // 5. Executar comando no terminal do agente
    await input.fill("echo AGENT_PTY_READY");
    await agentCard.locator(".canvas-terminal-send-btn").click();

    await page.waitForFunction(
      () => {
        const pre = document.querySelector(".canvas-card[data-node-kind=agent] .canvas-terminal-screen");
        return pre && pre.textContent && pre.textContent.includes("AGENT_PTY_READY");
      },
      { timeout: 8000 },
    );

    // 6. Apagar o agente pelo ponto vermelho dos traffic lights
    await dotClose.click();
    await page.waitForSelector(".canvas-card[data-node-kind=agent]", { state: "detached", timeout: 5000 });
    expect(await page.locator(".canvas-card[data-node-kind=agent]").count()).toBe(0);

    const statusText = await page.locator("#status").textContent();
    expect(statusText).not.toContain("erro");
  });

  it("abre modal completo de terminal, descobre shells e cria terminal configurado no canvas", { timeout: 35_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Terminal Config WS");

    // 1. Clicar no botão "+ Terminal" da dock flutuante
    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 6000 });

    // 2. Aguarda descoberta de shells renderizar cards
    await page.waitForSelector(".quickstart-card", { timeout: 10_000 });
    const shellCards = await page.locator(".quickstart-card").count();
    expect(shellCards).toBeGreaterThan(0);

    // 3. Preenche nome customizado e comando inicial
    await page.fill("#terminal-name-input", "Worker ConPTY");
    await page.fill("#terminal-init-cmd-input", "echo WORKER_STARTED");
    await page.click("#terminal-modal-submit");

    // 4. Modal fecha e nó de terminal é renderizado
    await page.waitForSelector("#terminal-create-modal", { state: "hidden", timeout: 6000 });
    await page.waitForSelector(".canvas-card[data-node-kind=terminal]", { timeout: 10_000 });

    const termCard = page.locator(".canvas-card[data-node-kind=terminal]");
    expect(await termCard.count()).toBe(1);

    // 5. Verifica se o comando inicial foi emitido
    await page.waitForFunction(
      () => {
        const pre = document.querySelector(".canvas-card[data-node-kind=terminal] .canvas-terminal-screen");
        return pre && pre.textContent && pre.textContent.includes("WORKER_STARTED");
      },
      { timeout: 10_000 },
    );
  });
});
