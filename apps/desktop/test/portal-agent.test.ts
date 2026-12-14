import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWorkspace, invoke as rawInvoke, launch, makeUserData, removeDir, waitUntil, type Running } from "./helpers.js";
import { dumpAgentEnv } from "./shell-cmds.ts";

const execFileAsync = promisify(execFile);
const CLI = resolve(import.meta.dirname, "../../../scripts/agent-tools/calixto.mjs");

async function invoke(page: Parameters<typeof rawInvoke>[0], method: string, params: unknown = {}): Promise<any> {
  const reply = await rawInvoke(page, method, params);
  if (!reply.ok) throw new Error(`${method}: ${reply.error.code} ${reply.error.message}`);
  return reply.result;
}

const PAGE = `<!doctype html><html lang="pt"><head><meta charset="utf-8"><title>Loja QA</title></head><body>
<h1>Loja QA</h1>
<p>Esta é a FRASE-PESQUISA-42 que o agente precisa conseguir ler sem árvore de acessibilidade.</p>
<a href="/b">Página B</a>
<form id="f" onsubmit="event.preventDefault();document.getElementById('searched').textContent='busca: '+document.getElementById('search').value">
  <input id="search" aria-label="Busca"></form>
<input id="email" aria-label="E-mail">
<button id="send" onclick="console.error('falha-simulada');document.getElementById('out').textContent='Enviado: '+document.getElementById('email').value">Enviar</button>
<p id="out"></p><p id="searched"></p>
<script>fetch('/missing');setTimeout(function(){var d=document.createElement('div');d.id='tardio';d.textContent='carregou';document.body.append(d)},700)</script>
<div style="height:3000px">fim da página</div></body></html>`;

describe("Portal controlado por um agente (CLI dentro do terminal do app)", () => {
  let running: Running;
  let server: Server;
  let origin: string;
  let dir: string;

  beforeEach(async () => {
    server = createServer((req, res) => {
      if (req.url === "/missing") return void res.writeHead(404).end("nada");
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(PAGE);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    dir = mkdtempSync(join(tmpdir(), "calixto-portal-agent-"));
    running = await launch(makeUserData());
  });

  afterEach(async () => {
    try {
      await running.app.close();
    } finally {
      removeDir(running.userData);
      rmSync(dir, { recursive: true, force: true });
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  /** Abre um terminal no app e captura o ambiente que o app dá a todo agente (pipe, token, terminal, projeto). */
  async function agentEnv(): Promise<NodeJS.ProcessEnv> {
    const { page } = running;
    const file = join(dir, "env.txt");
    await page.click("#toolbar-add-terminal");
    await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
    await page.fill("#terminal-init-cmd-input", dumpAgentEnv(file));
    await page.click("#terminal-modal-submit");
    await waitUntil(() => existsSync(file) && readFileSync(file, "utf8").split("|").length === 3, 20_000, "ambiente do agente");
    const [pipe, token, terminalId] = readFileSync(file, "utf8").split("|");
    return { ...process.env, CALIXTO_PIPE: pipe!, CALIXTO_TOKEN: token!, CALIXTO_TERMINAL_ID: terminalId! }; // o projeto não vem no ambiente: o CLI descobre o ativo, como no uso real
  }

  it("cria o portal, lê o texto, acha seletores, preenche, clica por texto, aperta teclas, espera, vê erros e tira screenshot", { timeout: 180_000 }, async () => {
    const { page } = running;
    await createWorkspace(page, "Agente QA");
    const wsId = await page.evaluate(() => (window as any).__currentWorkspaceId as string);
    const env = await agentEnv();
    const cli = (...args: string[]) => execFileAsync("node", [CLI, ...args], { env, timeout: 60_000 });
    const fail = async (...args: string[]) => cli(...args).then(() => { throw new Error("deveria ter falhado: " + args.join(" ")); }, (e: { stderr?: string; code?: number }) => e);

    expect((await cli("portal", "list")).stdout).toContain("Nenhum nó de portal");
    // sem portal, os comandos dizem o que fazer (e não inventam página)
    expect((await fail("portal", "text")).stderr).toContain("portal create");

    // ---- criar: antes o CLI mandava kind "portal" e o daemon recusava
    const created = await cli("portal", "create", origin, "--title", "Loja");
    expect(created.stdout).toMatch(/Portal criado: \[[\w-]+\] .*"Loja QA" \(HTTP 200\)/);
    const nodes = await invoke(page, "node.list", { workspaceId: wsId });
    const portal = nodes.find((n: any) => n.payload?.type === "portal");
    expect(portal).toBeTruthy();
    const caller = nodes.find((n: any) => n.payload?.terminalId === env["CALIXTO_TERMINAL_ID"]);
    const conns = await invoke(page, "connection.list", { workspaceId: wsId });
    expect(conns.some((c: any) => c.kind === "comm" && [c.from, c.to].sort().join() === [portal.id, caller.id].sort().join())).toBe(true);
    // nasce ao lado do terminal, sem encostar nele
    expect(portal.x).toBeGreaterThanOrEqual(caller.x + caller.w);
    expect((await cli("portal", "list")).stdout).toContain("Loja");

    // ---- pesquisa: texto da página, não só a árvore
    const text = (await cli("portal", "text")).stdout;
    expect(text).toContain("FRASE-PESQUISA-42");
    expect(text).toContain("fim da página");
    expect(text).not.toMatch(/<h1>|onclick/);
    expect((await cli("portal", "text", "Loja", "--selector", "h1")).stdout).toContain("Loja QA");
    expect((await cli("portal", "links")).stdout).toContain(`${origin}/b`);

    // ---- QA: elementos com seletor utilizável
    const els = (await cli("portal", "elements")).stdout;
    expect(els).toContain("#email");
    expect(els).toContain("#send");
    expect(els).toContain('"Enviar"');

    await cli("portal", "fill", "Loja", "#email", "maria@teste.com");
    expect((await cli("portal", "click", "Loja", "--text", "Enviar")).stdout).toContain('clicou em "Enviar"');
    expect(JSON.parse((await cli("portal", "eval", "Loja", "document.getElementById('out').textContent")).stdout)).toBe("Enviado: maria@teste.com");
    expect((await fail("portal", "click", "Loja", "--text", "Botão que não existe")).stderr).toContain("nenhum elemento clicável");

    // Enter envia o formulário (tecla de verdade)
    await cli("portal", "click", "Loja", "#search");
    await cli("portal", "press", "Loja", "a");
    await cli("portal", "press", "Loja", "b");
    await cli("portal", "press", "Loja", "Enter");
    expect(JSON.parse((await cli("portal", "eval", "Loja", "document.getElementById('searched').textContent")).stdout)).toBe("busca: ab");
    expect((await fail("portal", "press", "Loja", "TeclaInventada")).stderr).toContain("tecla desconhecida");

    // esperar o que aparece depois (e falhar com clareza quando não aparece)
    expect((await cli("portal", "wait", "Loja", "#tardio", "--timeout", "8")).stdout).toContain("apareceu");
    expect((await cli("portal", "wait", "Loja", "--text", "carregou", "--timeout", "3")).stdout).toContain("apareceu");
    expect((await fail("portal", "wait", "Loja", "#nunca", "--timeout", "1")).stderr).toContain("não apareceu");

    // rolar
    const scrolled = (await cli("portal", "scroll", "Loja", "bottom")).stdout;
    expect(scrolled).toMatch(/posição [1-9]\d* de /);

    // console, exceções e erros de rede viram texto
    const logs = (await cli("portal", "console", "Loja")).stdout;
    expect(logs).toContain("falha-simulada");
    expect(logs).toMatch(/HTTP 404: .*\/missing/);
    expect((await cli("portal", "console", "Loja", "--clear")).stdout).toContain("falha-simulada");
    expect((await cli("portal", "console", "Loja")).stdout).toContain("Nenhuma mensagem");

    // screenshot: arquivo PNG de verdade
    const shot = (await cli("portal", "screenshot", "Loja")).stdout;
    const path = /salvo em: (.+?) \(\d+x\d+\)/.exec(shot)?.[1];
    expect(path).toBeTruthy();
    expect(statSync(path!).size).toBeGreaterThan(2000);
    expect(readFileSync(path!).subarray(1, 4).toString("ascii")).toBe("PNG");
    rmSync(path!, { force: true });

    // portal que não existe: erro que lista os existentes
    expect((await fail("portal", "text", "Outro")).stderr).toContain("não encontrado");
  });
});
