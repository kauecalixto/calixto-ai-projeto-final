import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWorkspace, invoke, launch, makeUserData, removeDir, type Running } from "./helpers.js";

/**
 * INDEPENDÊNCIA do LM Studio, com agentes REAIS (Claude Code e Codex) dentro do app:
 * a tradução está LIGADA (pt -> en), mas o tradutor falha. O agente tem de continuar funcionando: receber o texto original,
 * responder, e o chat mostrar a resposta sem perder conteúdo e sem botão de "original" (nada foi traduzido).
 *
 * Cenários (cada um com Claude Code e Codex):
 *   A) LM Studio desligado: nada escuta no endereço configurado (o teste NÃO precisa do LM Studio).
 *   B) servidor do LM Studio ligado, mas o modelo configurado não está carregado/disponível (precisa só do servidor, sem modelo).
 * Gasta cota real dos agentes (uma pergunta curta por caso). Só roda sob pedido: CALIXTO_REAL_AGENTS=1.
 */
const enabled = process.env.CALIXTO_REAL_AGENTS === "1";
const LM = process.env.CALIXTO_LMSTUDIO_URL ?? "http://127.0.0.1:1234/v1";
const DEAD = "http://127.0.0.1:9/v1"; // porta 9 (discard): nada escuta
const REPO = "C:/Users/kaues/source/repos/opencanvas-ai";
const NL = String.fromCharCode(10);
const PROMPT_PT = "Por favor, explique em duas frases curtas o que é um terminal de computador e para que ele serve.";

const lmServerUp = async (): Promise<boolean> => {
  try {
    return (await fetch(`${LM}/models`, { signal: AbortSignal.timeout(3000) })).ok;
  } catch {
    return false;
  }
};
const lmLoadedModels = async (): Promise<string[]> => {
  try {
    const j = (await (await fetch(`${LM}/models`, { signal: AbortSignal.timeout(3000) })).json()) as { data?: Array<{ id: string }> };
    return (j.data ?? []).map((m) => m.id);
  } catch {
    return [];
  }
};

const CASES = [
  { name: "Claude Code", command: `Set-Location ${REPO}; claude --model haiku`, ready: /\?forshortcuts|Try"|shift\+tab|bypasspermissions|automodeon/i },
  { name: "Codex", command: "Set-Location C:/Users/kaues; codex --sandbox read-only --ask-for-approval never", ready: /Askcodextodoanything/i },
] as const;
const SCENARIOS = [
  { id: "A-desligado", label: "LM Studio desligado", baseUrl: DEAD, needsServer: false },
  { id: "B-sem-modelo", label: "servidor ligado, modelo indisponível", baseUrl: LM, needsServer: true },
] as const;

describe.skipIf(!enabled)("Independência do LM Studio com agente REAL", () => {
  let running: Running;
  beforeEach(async () => {
    running = await launch(makeUserData(), { CALIXTO_TERMINAL_RENDERER: "auto" });
  });
  afterEach(async () => {
    try {
      await running.app.close();
    } finally {
      removeDir(running.userData);
    }
  });

  for (const sc of SCENARIOS) {
    for (const ag of CASES) {
      it(`${sc.label} / ${ag.name}: o agente segue funcionando, recebe o original e a resposta aparece inteira`, { timeout: 400_000 }, async () => {
        if (sc.needsServer) {
          expect(await lmServerUp(), `servidor do LM Studio precisa estar ligado em ${LM} (sem modelo carregado)`).toBe(true);
          expect(await lmLoadedModels(), "este cenário exige NENHUM modelo carregado").not.toContain("cle-test");
        }
        const { page } = running;
        await createWorkspace(page, `${sc.id} ${ag.name}`);
        const wsId = await page.evaluate(() => (window as unknown as { __currentWorkspaceId: string }).__currentWorkspaceId);
        const set = await invoke(page, "language.settings.set", {
          settings: {
            enabled: true, userLang: "pt", defaultAgentLang: "en", showOriginal: true, verifyTranslation: "suspicious",
            provider: { kind: "lmstudio", baseUrl: sc.baseUrl, model: "cle-test" },
          },
        });
        expect(set.ok).toBe(true);
        // a interface lê as configurações de novo ao abrir a aba Idioma; força a leitura agora (como no teste com tradução ligada)
        await page.evaluate(() => (window as unknown as { calixto: { invoke(m: string, p: unknown): Promise<unknown> } }).calixto.invoke("language.settings.get", {}));
        await page.locator("#viewport").click({ button: "right", position: { x: 300, y: 250 } });
        await page.locator("#context-menu .ctx-item", { hasText: "Adicionar" }).first().hover();
        await page.locator("#context-menu .ctx-submenu .ctx-item", { hasText: "Agente…" }).click();
        await page.waitForSelector("#terminal-create-modal:not([hidden])", { timeout: 8000 });
        await page.click("#role-new");
        await page.fill("#role-new-name", "Explicador");
        await page.fill("#role-new-prompt", "Responda de forma breve.");
        await page.click("#role-new-save");
        await page.click('.nt-tab[data-nt-tab="details"]');
        await page.fill("#terminal-name-input", "Real");
        await page.fill("#terminal-init-cmd-input", ag.command);
        await page.click('.nt-tab[data-nt-tab="look"]');
        await page.click('#look-seg [data-look="chat"]');
        await page.check("#chat-start");
        await page.click("#terminal-modal-submit");
        await page.waitForSelector(".canvas-card.chat-mode", { timeout: 15_000 });

        const screenText = async (): Promise<string> => {
          const l = await invoke(page, "terminal.list", { workspaceId: wsId });
          const id = l.ok ? ((l.result as Array<{ id: string }>)[0]?.id ?? "") : "";
          if (!id) return "";
          const r = await invoke(page, "terminal.screen", { workspaceId: wsId, terminalId: id });
          return r.ok ? (r.result as { lines: string[] }).lines.join(NL).replace(/\s+/g, "") : "";
        };
        const until = async (fn: () => Promise<boolean>, ms: number, label: string) => {
          const stop = Date.now() + ms;
          while (Date.now() < stop) {
            if (await fn()) return;
            await page.waitForTimeout(1000);
          }
          throw new Error(`timeout: ${label}` + NL + (await screenText()).slice(-1000));
        };
        await until(async () => ag.ready.test(await screenText()), 90_000, `${ag.name} pronto`);
        let last = "";
        let still = 0;
        await until(async () => {
          const s = await screenText();
          still = s === last ? still + 1 : 0;
          last = s;
          return still >= 6;
        }, 90_000, `${ag.name} com a tela parada`);

        const card = page.locator(".canvas-card.chat-mode");
        const t0 = Date.now();
        await card.locator(".chat-input").fill(PROMPT_PT);
        await card.locator(".chat-input").press("Enter");
        await page.waitForFunction(() => {
          const all = document.querySelectorAll(".chat-bubble.chat-agent");
          const b = all[all.length - 1];
          return !!b && !b.classList.contains("chat-waiting") && (b.textContent ?? "").trim().length > 20;
        }, undefined, { timeout: 250_000 });
        const total = Date.now() - t0;

        // 1) o agente real recebeu o português digitado (a tradução falhou, o pedido seguiu no original)
        expect(await screenText(), "o agente real recebeu o texto original").toContain("Porfavor,explique");
        expect(((await card.locator(".chat-bubble.chat-user").first().textContent()) ?? "").trim()).toContain(PROMPT_PT);
        // 2) nada foi traduzido: sem botão de original/tradução em nenhuma bolha
        expect(await card.locator(".chat-orig-btn").count(), "nada traduzido, nada a alternar").toBe(0);
        // 2b) o chat AVISA, em linguagem clara, que o texto seguiu no idioma original
        const note = ((await card.locator(".chat-bubble.chat-user .chat-lang-note").first().textContent({ timeout: 5000 })) ?? "").trim();
        expect(note).toBe("tradutor indisponível: enviado no idioma original");
        // 3) a resposta aparece inteira, uma única vez, sem a interface do agente
        const agentBubbles = card.locator(".chat-bubble.chat-agent");
        expect(await agentBubbles.count(), "uma única resposta (sem duplicar)").toBe(1);
        const reply = ((await agentBubbles.last().textContent()) ?? "").trim(); // sem tradução a bolha não tem .chat-bubble-text
        expect(reply.length).toBeGreaterThan(40);
        expect(reply).not.toMatch(/[❯›✻]|Brewed|Churned|Worked for|for shortcuts|Ask Codex/);
        expect(reply).not.toContain("Por favor, explique em duas frases"); // sem o eco da pergunta
        // 4) o motor registrou o fallback e nenhuma tradução
        const m = await invoke(page, "language.metrics", {});
        const snap = m.ok ? ((m.result as { snapshot: { translations: number; fallbacks?: number; failures?: number } }).snapshot) : null;
        expect(snap, "métricas disponíveis").not.toBeNull();
        expect(snap!.translations).toBe(0);
        expect((snap!.fallbacks ?? 0) + (snap!.failures ?? 0), "o fallback ficou registrado").toBeGreaterThan(0);

        const demo = process.env["CALIXTO_DEMO_SHOTS"] ?? "";
        if (demo) {
          mkdirSync(demo, { recursive: true });
          await page.screenshot({ path: join(demo, `${ag.name.replace(/\s+/g, "-")}-${sc.id}.png`) });
        }
        process.stdout.write(
          [`[${sc.label} / ${ag.name}] EVIDÊNCIA`, `  tempo até a resposta: ${total} ms`, `  métricas: ${JSON.stringify(snap)}`, `  resposta no chat: ${JSON.stringify(reply.slice(0, 300))}`].join(NL) + NL,
        );
      });
    }
  }
});
