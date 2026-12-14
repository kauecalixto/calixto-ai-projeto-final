import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWorkspace, invoke as rawInvoke, launch, makeUserData, removeDir, waitUntil, type Running } from "./helpers.js";

// WSL só existe no Windows (o item some das configurações em macOS e Linux)
describe.skipIf(process.platform !== "win32")("Terminais em WSL pela interface", () => {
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

  it("\"Executa em\" lista as distribuições WSL (sem as do Docker), abre um shell Linux e o card ganha o selo WSL; a opção desliga tudo", { timeout: 150_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Linux");
    const detect = await rawInvoke(page, "runtime.detect", { runtime: "wsl" });
    const distros: string[] = detect.ok ? (((detect.result.details as { distros?: string[] } | undefined)?.distros ?? []).filter((n) => !/^docker-desktop/i.test(n))) : [];
    if (distros.length === 0) {
      console.log("WSL indisponível nesta máquina: teste de interface pulado");
      return;
    }
    const distro = distros[0]!;

    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    await waitUntil(async () => (await page.locator("#terminal-env-select option").allTextContents()).includes(`WSL · ${distro}`), 15_000, "distribuição na lista");
    const options = await page.locator("#terminal-env-select option").allTextContents();
    expect(options[0]).toBe("Local (Windows)");
    expect(options.some((o) => /docker-desktop/i.test(o))).toBe(false);

    await page.selectOption("#terminal-env-select", `wsl:${distro}`);
    await page.fill("#terminal-name-input", "Linux1");
    await page.fill("#terminal-init-cmd-input", "echo OC-$((40+2)); uname -s");
    await page.click("#terminal-modal-submit");
    await page.waitForSelector('.canvas-card:has(.node-title:text-is("Linux1")) .env-badge', { timeout: 20_000 });
    expect(await page.locator('.canvas-card:has(.node-title:text-is("Linux1")) .env-badge').textContent()).toBe("WSL");
    await waitUntil(async () => {
      const t = (await page.locator('.canvas-card:has(.node-title:text-is("Linux1")) .canvas-terminal-screen').textContent()) ?? "";
      return t.includes("OC-42") && t.includes("Linux");
    }, 60_000, "saída do bash do Linux");

    // editar um terminal existente só mostra o ambiente (não dá para trocar um processo que já roda)
    await page.click("[data-testid=open-settings]");
    await page.click('.settings-tab[data-settings-tab="terminal"]');
    await page.uncheck("#set-wsl");
    await page.click("#settings-close");
    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    await page.waitForTimeout(500);
    expect(await page.locator("#terminal-env-select option").allTextContents()).toEqual(["Local (Windows)"]);
  });
});
