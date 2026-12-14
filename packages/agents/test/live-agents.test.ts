import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { createContext, openDatabase } from "@calixto/core";
import { AgentsClient } from "@calixto/protocol/client";
import { AgentsDaemon } from "../src/index.ts";

// TESTE AO VIVO: sobe agentes REAIS (Claude Code e Antigravity) e consome cota/modelo de verdade.
// Só roda com CALIXTO_LIVE_AGENTS=1 (ex.: `$env:CALIXTO_LIVE_AGENTS=1; pnpm -F @calixto/agents test live-agents`).
const live = process.env["CALIXTO_LIVE_AGENTS"] === "1";
const execFileAsync = promisify(execFile);
const CLI = resolve(__dirname, "../../../scripts/agent-tools/calixto.mjs");

// Estes testes rodam DENTRO de um Claude Code: não deixe o agente filho herdar o marcador de sessão do pai.
for (const key of Object.keys(process.env)) if (/^(CLAUDECODE|CLAUDE_CODE_|CLAUDE_AGENT_SDK)/i.test(key)) delete process.env[key];

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), "calixto-live-"));
  const work = mkdtempSync(join(tmpdir(), "calixto-live-work-"));
  writeFileSync(join(work, "README.md"), "# projeto de teste\n");
  const db = openDatabase(join(dir, "t.db"));
  const secret = randomBytes(32).toString("hex");
  const daemon = new AgentsDaemon({ ctx: createContext(db), token: secret });
  const pipe = await daemon.listen();
  const ui = await AgentsClient.connect(pipe, secret);
  cleanups.push(async () => {
    ui.close();
    await daemon.close();
    try {
      db.close();
    } catch {
      // ignore
    }
    rmSync(dir, { recursive: true, force: true });
    try {
      rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    } catch {
      // the agent may still hold the folder for a moment; it is a temp dir
    }
  });
  const ws = await ui.request("workspace.create", { name: "Live" });
  const lead = daemon.pty.create(ws.id, { shell: "powershell" });
  await ui.request("node.add", { workspaceId: ws.id, kind: "agent", x: 0, y: 0, w: 360, h: 240, payload: { name: "Coordenador", terminalId: lead.id } });
  const env = {
    ...process.env,
    CALIXTO_PIPE: pipe,
    CALIXTO_TERMINAL_ID: lead.id,
    CALIXTO_TOKEN: daemon.pty.tokenForTerminal(ws.id, lead.id)!,
    CALIXTO_WORKSPACE_ID: ws.id,
  };
  const cli = (...args: string[]) => execFileAsync("node", [CLI, ...args], { env, timeout: 300_000 });
  const screenOf = async (name: string) => {
    const nodes = await ui.request("node.list", { workspaceId: ws.id });
    const node = nodes.find((n) => (n.payload as { name?: string } | null)?.name === name)!;
    return daemon.pty.screen(ws.id, (node.payload as { terminalId: string }).terminalId).join("\n");
  };
  return { daemon, ui, ws, cli, work, screenOf };
}

describe.skipIf(!live)("orquestração com agentes reais", () => {
  for (const preset of ["claude-code", "antigravity"] as const) {
    it(`${preset}: o Coordenador recruta, pergunta e recebe a resposta real do agente`, async () => {
      const s = await setup();
      // O marcador só existe na RESPOSTA: o texto digitado traz a conta, não o resultado.
      const marker = "PONG-4271";
      const recruited = await s.cli("recruit", "Worker", "--preset", preset, "--dir", s.work);
      console.log(`[${preset}] recruit:`, recruited.stdout.trim());

      await new Promise((r) => setTimeout(r, 12_000));
      let screen = await s.screenOf("Worker");
      console.log(`[${preset}] tela após o boot:\n${screen.slice(-1800)}`);

      // Pasta nova: o agente pergunta "confia nesta pasta?". O teste aceita só nesta pasta temporária.
      if (/trust/i.test(screen)) {
        console.log(`[${preset}] aceitando o diálogo de confiança da pasta temporária`);
        // Cada agente abre com uma opção diferente marcada: só desce se a marcada for "No, exit".
        const selected = screen.split("\n").find((l) => /^\s*[❯>]\s+\S/.test(l)) ?? "";
        if (/no|exit/i.test(selected)) {
          await s.cli("ask", "Worker", "--raw", "\\e[B");
          await new Promise((r) => setTimeout(r, 500));
        }
        await s.cli("ask", "Worker", "--raw", "\\r");
        await new Promise((r) => setTimeout(r, 8_000));
        screen = await s.screenOf("Worker");
        console.log(`[${preset}] tela após aceitar:\n${screen.slice(-1800)}`);
      }

      let reply = "";
      try {
        const asked = await s.cli(
          "ask",
          "Worker",
          "Calcule 4200 + 71 e responda somente com PONG- seguido do número, sem espaços e sem mais nada.",
          "--timeout",
          "150",
        );
        reply = asked.stdout;
      } catch (error) {
        reply = `ERRO: ${(error as { stderr?: string }).stderr ?? String(error)}`;
      }
      console.log(`[${preset}] resposta do ask:\n${reply}`);
      console.log(`[${preset}] tela final:\n${(await s.screenOf("Worker")).slice(-1800)}`);
      expect(reply).toContain(marker);
    }, 400_000);
  }
});
