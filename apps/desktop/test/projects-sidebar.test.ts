import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWorkspace, invoke as rawInvoke, launch, makeUserData, removeDir, waitUntil, type Running } from "./helpers.js";
import { WHERE_AM_I } from "./shell-cmds.ts";

async function invoke(page: Parameters<typeof rawInvoke>[0], method: string, params: unknown = {}): Promise<any> {
  const reply = await rawInvoke(page, method, params);
  if (!reply.ok) throw new Error(`${method}: ${reply.error.code} ${reply.error.message}`);
  return reply.result;
}

describe("Espaços de trabalho (projetos): adicionar pasta, renomear e remover", () => {
  let running: Running;
  let tempRoot: string | null = null;

  beforeEach(async () => {
    running = await launch(makeUserData());
  });

  afterEach(async () => {
    try {
      await running.app.close();
    } finally {
      removeDir(running.userData);
      // só depois de fechar o app: o PowerShell do terminal ainda segura a pasta como diretório atual
      if (tempRoot) rmSync(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      tempRoot = null;
    }
  });

  it("adiciona projeto a partir de uma pasta e o terminal novo abre nela", { timeout: 90_000 }, async () => {
    const { page } = running;
    const root = realpathSync(mkdtempSync(join(tmpdir(), "calixto-proj-")));
    tempRoot = root;
    const dir = join(root, "meu-projeto");
    mkdirSync(dir);
    {
      await running.app.evaluate(({ dialog }, picked) => {
        dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [picked] })) as never;
      }, dir);

      await page.click("[data-testid=add-project-folder]");
      await page.waitForFunction(() => document.querySelector("[data-testid=title]")?.textContent === "meu-projeto", undefined, { timeout: 15_000 });
      expect(await page.locator(".workspace-item .ws-dir").textContent()).toBe(dir);
      expect(await page.locator("#workspace-count").textContent()).toBe("1");

      await page.click("#toolbar-add-terminal");
      await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
      await page.fill("#terminal-init-cmd-input", WHERE_AM_I);
      await page.click("#terminal-modal-submit");
      await page.waitForFunction((d) => (document.querySelector(".canvas-terminal-screen")?.textContent ?? "").includes(d), dir, { timeout: 20_000 });

      // cancelar o seletor não cria nada
      await running.app.evaluate(({ dialog }) => {
        dialog.showOpenDialog = (async () => ({ canceled: true, filePaths: [] })) as never;
      });
      await page.click("[data-testid=add-project-folder]");
      await page.waitForTimeout(500);
      expect(await page.locator(".workspace-item").count()).toBe(1);
    }
  });

  it("renomeia (✎ e Enter) e remove (× + confirmação), inclusive o último projeto", { timeout: 90_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Alfa");
    await createWorkspace(page, "Beta");
    expect(await page.locator("#workspace-count").textContent()).toBe("2");

    // renomear
    const alfa = page.locator(".workspace-item", { hasText: "Alfa" });
    await alfa.hover();
    await alfa.locator(".ws-rename").click();
    await page.fill(".ws-rename-input", "Alfa 2");
    await page.keyboard.press("Enter");
    await waitUntil(async () => ((await invoke(page, "workspace.list")) as Array<{ name: string }>).some((w) => w.name === "Alfa 2"), 10_000, "renomeado");
    expect(await page.locator("[data-testid=workspace-list] .ws-name").allInnerTexts()).toEqual(["Alfa 2", "Beta"]);

    // Esc cancela
    const beta = page.locator(".workspace-item", { hasText: "Beta" });
    await beta.hover();
    await beta.locator(".ws-rename").click();
    await page.fill(".ws-rename-input", "Nao salva");
    await page.keyboard.press("Escape");
    expect(await page.locator("[data-testid=workspace-list] .ws-name").allInnerTexts()).toEqual(["Alfa 2", "Beta"]);

    // cancelar a confirmação mantém o projeto
    await beta.hover();
    await beta.locator(".ws-delete").click();
    await page.click("#confirm-modal-cancel");
    expect(await page.locator(".workspace-item").count()).toBe(2);

    // remover o ativo (Beta) seleciona o outro
    await beta.hover();
    await beta.locator(".ws-delete").click();
    await page.click("#confirm-modal-confirm");
    await page.waitForFunction(() => document.querySelector("[data-testid=title]")?.textContent === "Alfa 2", undefined, { timeout: 10_000 });
    expect(((await invoke(page, "workspace.list")) as Array<{ name: string }>).map((w) => w.name)).toEqual(["Alfa 2"]);

    // remover o último volta ao estado vazio
    const last = page.locator(".workspace-item");
    await last.hover();
    await last.locator(".ws-delete").click();
    await page.click("#confirm-modal-confirm");
    await page.waitForFunction(() => document.querySelector("[data-testid=title]")?.textContent === "Selecione um Workspace", undefined, { timeout: 10_000 });
    expect(await page.locator(".workspace-item").count()).toBe(0);
    expect(await page.locator("#workspace-count").textContent()).toBe("0");
    // sem projeto não há onde criar terminal: o modal não abre
    await page.click("#toolbar-add-terminal");
    await page.waitForTimeout(400);
    expect(await page.locator("#terminal-create-modal").isHidden()).toBe(true);
  });

  it("mostra ao lado de cada projeto quantos terminais estão abertos (inclusive o projeto que não está ativo)", { timeout: 90_000 }, async () => {
    const { page } = running;
    const addTerminal = async (name: string) => {
      await page.click("#toolbar-add-terminal");
      await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
      await page.fill("#terminal-name-input", name);
      await page.click("#terminal-modal-submit");
      await page.waitForSelector(`.canvas-card:has(.node-title:text-is("${name}"))`, { timeout: 15_000 });
    };
    const badge = (project: string) => page.locator(".workspace-item", { hasText: project }).locator(".ws-badge");

    await createWorkspace(page, "Alfa");
    expect(await badge("Alfa").count()).toBe(0); // sem terminal, sem número
    await addTerminal("A1");
    await addTerminal("A2");
    await waitUntil(async () => (await badge("Alfa").textContent().catch(() => null)) === "2", 10_000, "Alfa = 2");

    await createWorkspace(page, "Beta");
    await addTerminal("B1");
    await waitUntil(async () => (await badge("Beta").textContent().catch(() => null)) === "1", 10_000, "Beta = 1");
    // Alfa não está ativo: o número vem do daemon
    await waitUntil(async () => (await badge("Alfa").textContent().catch(() => null)) === "2", 10_000, "Alfa continua 2");
    // o selo tem o ícone de terminal além do número
    expect(await badge("Alfa").locator("svg.ws-badge-icon").count()).toBe(1);
    expect(await badge("Alfa").getAttribute("title")).toBe("2 terminais abertos");
    expect(await badge("Beta").getAttribute("title")).toBe("1 terminal aberto");

    // terminal criado fora da interface num projeto inativo (ex.: pela CLI): o número vem do daemon ao reselecionar
    const all = (await invoke(page, "workspace.list")) as Array<{ id: string; name: string }>;
    const alfaId = all.find((w) => w.name === "Alfa")!.id;
    await invoke(page, "terminal.create", { workspaceId: alfaId, shell: "powershell" });
    await page.locator(".workspace-item", { hasText: "Beta" }).click();
    await waitUntil(async () => (await badge("Alfa").textContent().catch(() => null)) === "3", 10_000, "Alfa = 3 via daemon");

    // encerrar o terminal do projeto ativo baixa o número
    const wsId = await page.evaluate(() => (window as any).__currentWorkspaceId as string);
    const terms = (await invoke(page, "terminal.list", { workspaceId: wsId })) as Array<{ id: string }>;
    await invoke(page, "terminal.kill", { workspaceId: wsId, terminalId: terms[0]!.id });
    await waitUntil(async () => (await badge("Beta").count()) === 0, 15_000, "Beta zerado");
  });
});
