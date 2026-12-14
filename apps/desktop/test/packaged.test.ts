import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { _electron as electron } from "playwright-core";

// O build deste repositório (e não o de outro worktree): rode `pnpm package:win` antes.
const DIST = resolve(fileURLToPath(new URL("../../../dist/Calixto-win32-x64", import.meta.url)));
const EXE_PATH = join(DIST, "Calixto.exe");
const APP_PATH = join(DIST, "resources", "app");

type Reply = { ok: true; result: any } | { ok: false; error: { code: string; message: string } };

describe.skipIf(process.platform !== "win32")("Verificação do Executável Empacotado para Windows", () => {
  it("inicia a partir do Calixto.exe e um agente cria um terminal pela CLI empacotada", { timeout: 90_000 }, async () => {
    const userData = mkdtempSync(join(tmpdir(), "calixto-packaged-"));
    try {
      const app = await electron.launch({
        executablePath: EXE_PATH,
        args: [APP_PATH, `--user-data-dir=${userData}`],
        env: { ...process.env, CALIXTO_E2E: "1" },
        timeout: 30_000,
      });

      const page = await app.firstWindow();
      await page.waitForSelector("body[data-ready=true]", { state: "attached", timeout: 25_000 });
      expect(await page.title()).toBe("Calixto AI");

      const invoke = (method: string, params: unknown = {}) =>
        page.evaluate(([m, p]) => (window as any).calixto.invoke(m, p) as Promise<Reply>, [method, params] as const);
      const ok = async (method: string, params: unknown = {}) => {
        const r = await invoke(method, params);
        if (!r.ok) throw new Error(`${method}: ${r.error.code} ${r.error.message}`);
        return r.result;
      };

      // Um terminal "Lead" real; o comando é digitado nele como um agente faria, usando a CLI DENTRO do pacote.
      const ws = await ok("workspace.create", { name: "Empacotado" });
      await page.reload();
      await page.waitForSelector("body[data-ready=true]", { state: "attached", timeout: 25_000 });
      await ok("appState.set", { key: "activeWorkspaceId", value: ws.id });
      const lead = await ok("terminal.create", { workspaceId: ws.id, shell: "powershell" });
      await ok("node.add", { workspaceId: ws.id, kind: "terminal", x: 0, y: 0, w: 360, h: 240, payload: { name: "Lead", terminalId: lead.id } });
      await ok("terminal.write", {
        workspaceId: ws.id,
        terminalId: lead.id,
        data: 'calixto recruit "Pack Scout" --command "echo PACKAGED-RECRUIT-UP"\r',
      });

      let scoutTerminal = "";
      const end = Date.now() + 40_000;
      while (Date.now() < end && !scoutTerminal) {
        const nodes = (await ok("node.list", { workspaceId: ws.id })) as Array<{ payload: any }>;
        scoutTerminal = nodes.find((n) => n.payload?.name === "Pack Scout")?.payload?.terminalId ?? "";
        if (!scoutTerminal) await new Promise((r) => setTimeout(r, 500));
      }
      expect(scoutTerminal, "recruit pela CLI empacotada não criou o nó").toBeTruthy();

      let output = "";
      const end2 = Date.now() + 20_000;
      while (Date.now() < end2 && !output.includes("PACKAGED-RECRUIT-UP")) {
        output = (await ok("terminal.scrollback", { workspaceId: ws.id, terminalId: scoutTerminal })).data;
        if (!output.includes("PACKAGED-RECRUIT-UP")) await new Promise((r) => setTimeout(r, 500));
      }
      expect(output).toContain("PACKAGED-RECRUIT-UP");

      await app.close();
    } finally {
      rmSync(userData, { recursive: true, force: true, maxRetries: 10 });
    }
  });

  it("um agente que termina depois avisa o orquestrador sozinho (calixto task send --async, no pacote)", { timeout: 120_000 }, async () => {
    const userData = mkdtempSync(join(tmpdir(), "calixto-packaged-report-"));
    try {
      const app = await electron.launch({ executablePath: EXE_PATH, args: [APP_PATH, `--user-data-dir=${userData}`], env: { ...process.env, CALIXTO_E2E: "1" }, timeout: 30_000 });
      const page = await app.firstWindow();
      await page.waitForSelector("body[data-ready=true]", { state: "attached", timeout: 25_000 });
      const ok = async (method: string, params: unknown = {}) => {
        const r = (await page.evaluate(([m, p2]) => (window as any).calixto.invoke(m, p2) as Promise<Reply>, [method, params] as const)) as Reply;
        if (!r.ok) throw new Error(`${method}: ${r.error.code} ${r.error.message}`);
        return r.result;
      };
      const ws = await ok("workspace.create", { name: "Aviso empacotado" });
      await ok("appState.set", { key: "activeWorkspaceId", value: ws.id });
      await page.reload();
      await page.waitForSelector("body[data-ready=true]", { state: "attached", timeout: 25_000 });

      const lead = await ok("terminal.create", { workspaceId: ws.id, shell: "powershell" });
      const leadNode = await ok("node.add", { workspaceId: ws.id, kind: "agent", x: 0, y: 0, w: 360, h: 240, payload: { name: "Chefe", terminalId: lead.id } });
      await ok("agent.create", { workspaceId: ws.id, nodeId: leadNode.id, name: "Chefe" });
      const worker = await ok("terminal.create", { workspaceId: ws.id, shell: "powershell" });
      const workerNode = await ok("node.add", { workspaceId: ws.id, kind: "agent", x: 600, y: 0, w: 360, h: 240, payload: { name: "Operario", terminalId: worker.id } });
      await ok("agent.create", { workspaceId: ws.id, nodeId: workerNode.id, name: "Operario" });
      // conexão só de ida (chefe -> operário): o operário não conseguiria perguntar de volta
      await ok("connection.create", { workspaceId: ws.id, from: leadNode.id, to: workerNode.id, kind: "comm", directed: true });

      await ok("terminal.write", {
        workspaceId: ws.id,
        terminalId: lead.id,
        data: `calixto task send Operario "Start-Sleep 3; 'PACOTE-RESULTADO-' + (6*7)" --async\r`,
      });

      let screen = "";
      const end = Date.now() + 60_000;
      while (Date.now() < end && !(screen.includes("terminou a tarefa") && screen.includes("PACOTE-RESULTADO-42"))) {
        await new Promise((r) => setTimeout(r, 1000));
        screen = (await ok("terminal.screen", { workspaceId: ws.id, terminalId: lead.id })).lines.join("\n");
      }
      expect(screen).toContain("terminou a tarefa");
      expect(screen).toContain("PACOTE-RESULTADO-42");
      const tasks = (await ok("task.list", { workspaceId: ws.id })) as Array<{ status: string }>;
      expect(tasks.map((t) => t.status)).toEqual(["completed"]);
      await app.close();
    } finally {
      rmSync(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    }
  });

  it("o portal do executável empacotado abre uma página de verdade e um agente lê a árvore dela", { timeout: 90_000 }, async () => {
    const { createServer } = await import("node:http");
    const server = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end('<!doctype html><title>Página Empacotada</title><h1>Olá do pacote</h1><button>Confirmar</button>');
    });
    await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
    const port = (server.address() as { port: number }).port;
    const userData = mkdtempSync(join(tmpdir(), "calixto-packaged-portal-"));
    try {
      const app = await electron.launch({ executablePath: EXE_PATH, args: [APP_PATH, `--user-data-dir=${userData}`], env: { ...process.env, CALIXTO_E2E: "1" }, timeout: 30_000 });
      const page = await app.firstWindow();
      await page.waitForSelector("body[data-ready=true]", { state: "attached", timeout: 25_000 });
      const ok = async (method: string, params: unknown = {}) => {
        const r = (await page.evaluate(([m, p2]) => (window as any).calixto.invoke(m, p2) as Promise<Reply>, [method, params] as const)) as Reply;
        if (!r.ok) throw new Error(`${method}: ${r.error.code} ${r.error.message}`);
        return r.result;
      };
      const ws = await ok("workspace.create", { name: "Portal empacotado" });
      await ok("appState.set", { key: "activeWorkspaceId", value: ws.id });
      await page.reload();
      await page.waitForSelector("body[data-ready=true]", { state: "attached", timeout: 25_000 });
      await ok("node.add", { workspaceId: ws.id, kind: "file", x: 0, y: 0, w: 520, h: 380, payload: { type: "portal", url: "" } });
      await page.reload();
      await page.waitForSelector(".portal-card", { timeout: 20_000 });
      const node = (await ok("node.list", { workspaceId: ws.id })).find((n: any) => n.payload?.type === "portal");
      const nav = await ok("portal.navigate", { workspaceId: ws.id, nodeId: node.id, url: `http://127.0.0.1:${port}` });
      expect(nav).toMatchObject({ title: "Página Empacotada", status: 200 });
      const ax = await ok("portal.getAccessibilityTree", { workspaceId: ws.id, nodeId: node.id });
      expect(JSON.stringify(ax.tree)).toContain("Olá do pacote");
      expect(JSON.stringify(ax.tree)).toContain("Confirmar");
      await app.close();
    } finally {
      await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
      rmSync(userData, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    }
  });
});
