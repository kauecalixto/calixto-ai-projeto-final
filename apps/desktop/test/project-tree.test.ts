import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWorkspace, launch, makeUserData, removeDir, waitUntil, type Running } from "./helpers.js";

describe("Raiz do projeto na árvore de arquivos (sem dados inventados)", () => {
  let running: Running;
  const temps: string[] = [];

  beforeEach(async () => {
    running = await launch(makeUserData());
  });

  afterEach(async () => {
    try {
      await running.app.close();
    } finally {
      removeDir(running.userData);
      for (const t of temps.splice(0)) rmSync(t, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  });

  const tmp = (prefix: string) => {
    const d = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
    temps.push(d);
    return d;
  };
  const stubPicker = (dir: string) =>
    running.app.evaluate(({ dialog }, picked) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [picked] })) as never;
    }, dir);

  it("mostra os arquivos da pasta do projeto, com o nome real dela, e só mostra branch quando há git", { timeout: 120_000 }, async () => {
    const { page } = running;
    const root = tmp("calixto-tree-");
    const dir = join(root, "meu-app");
    mkdirSync(join(dir, "src"), { recursive: true });
    writeFileSync(join(dir, "README.md"), "# meu-app");
    writeFileSync(join(dir, "src", "index.ts"), "export {}");
    await stubPicker(dir);

    await page.click("[data-testid=add-project-folder]");
    await page.waitForFunction(() => document.querySelector("[data-testid=title]")?.textContent === "meu-app", undefined, { timeout: 15_000 });
    await page.click('[data-action="add-filetree"]');
    const card = page.locator('.canvas-card:has(.filetree-card), .filetree-card').first();
    await card.waitFor({ timeout: 15_000 });

    // o título é o nome real da pasta (não um nome inventado) e a lista tem os arquivos DELA
    const tree = page.locator(".filetree-card").first();
    await waitUntil(async () => (await tree.locator(".filetree-list-item, .filetree-grid-item, .filetree-row").count()) >= 2 || ((await tree.textContent()) ?? "").includes("README.md"), 15_000, "arquivos listados");
    const text = (await tree.textContent()) ?? "";
    expect(text).toContain("README.md");
    expect(text).toContain("src");
    expect(await page.locator(".node-title", { hasText: "meu-app" }).count()).toBeGreaterThan(0);
    expect(await tree.locator(".filetree-search-bar").evaluate((_el) => true)).toBe(true);
    // sem git na pasta: nenhum selo de branch inventado ("main")
    expect(await page.locator(".git-branch-badge").first().isHidden()).toBe(true);

    // entrar na subpasta mostra o arquivo de lá
    await tree.getByText("src", { exact: true }).first().dblclick();
    await waitUntil(async () => ((await tree.textContent()) ?? "").includes("index.ts"), 10_000, "subpasta");

    // com git de verdade na pasta, o selo mostra a branch real
    execFileSync("git", ["init", "-q", "-b", "principal"], { cwd: dir });
    await tree.locator(".node-btn", { hasText: "↻" }).click();
    await waitUntil(async () => ((await page.locator(".git-branch-badge").first().textContent()) ?? "").trim().endsWith("principal"), 15_000, "branch real");
  });

  it("projeto sem pasta mostra o aviso e deixa escolher; trocar a pasta recarrega a árvore", { timeout: 120_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Sem Pasta");
    await page.click('[data-action="add-filetree"]');
    await page.waitForSelector(".filetree-empty", { timeout: 15_000 });
    expect(await page.locator(".filetree-empty").textContent()).toContain("ainda não tem uma pasta");
    expect(await page.locator(".node-title", { hasText: "Arquivos" }).count()).toBeGreaterThan(0);

    const a = tmp("calixto-a-");
    writeFileSync(join(a, "so-no-a.txt"), "a");
    await stubPicker(a);
    await page.click(".filetree-empty .action-btn");
    await page.waitForFunction(() => (document.querySelector(".filetree-card")?.textContent ?? "").includes("so-no-a.txt"), undefined, { timeout: 15_000 });
    expect(await page.locator(".workspace-item .ws-dir").textContent()).toBe(a); // a barra lateral também mostra a pasta

    // trocar para outra pasta pelo botão 📁 da própria árvore
    const b = tmp("calixto-b-");
    writeFileSync(join(b, "so-no-b.txt"), "b");
    await stubPicker(b);
    await page.click(".filetree-folder-btn");
    await page.waitForFunction(() => (document.querySelector(".filetree-card")?.textContent ?? "").includes("so-no-b.txt"), undefined, { timeout: 15_000 });
    expect(((await page.locator(".filetree-card").first().textContent()) ?? "").includes("so-no-a.txt")).toBe(false);
  });
});
