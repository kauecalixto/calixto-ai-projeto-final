import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createWorkspace, invoke, launch, makeUserData, removeDir, type Running } from "./helpers.js";

/**
 * Conversa de PONTA A PONTA com um agente DE VERDADE (Claude Code ou Codex) dentro do terminal do app, com o Language Engine
 * ligado e o LM Studio REAL como tradutor:
 *   você escreve em português no chat -> o motor traduz -> o agente real recebe inglês -> responde em inglês ->
 *   o motor traduz a resposta -> o chat mostra português, e o botão "ver original" mostra o inglês do agente.
 *
 * Gasta cota de verdade do agente (um prompt curto e inofensivo por teste) e usa o modelo local, por isso só roda sob pedido:
 *   CALIXTO_REAL_AGENTS=1   (e o LM Studio com o modelo `cle-test` em http://127.0.0.1:1234/v1)
 * Não manda nada confidencial: o prompt é uma pergunta genérica. Os agentes usam a configuração DELES em ~/.claude e ~/.codex
 * (login); o app não toca nesses arquivos.
 */
const enabled = process.env.CALIXTO_REAL_AGENTS === "1";
const LM = process.env.CALIXTO_LMSTUDIO_URL ?? "http://127.0.0.1:1234/v1";
const MODEL = process.env.CALIXTO_LMSTUDIO_MODEL ?? "cle-test";
const REPO = "C:/Users/kaues/source/repos/opencanvas-ai";

const lmUp = async (): Promise<boolean> => {
  try {
    const r = await fetch(`${LM}/models`, { signal: AbortSignal.timeout(3000) });
    return r.ok;
  } catch {
    return false;
  }
};

interface AgentCase {
  readonly name: string;
  /** comando digitado no terminal do nó (PowerShell) */
  readonly command: string;
  /** o que a tela mostra quando o agente está pronto para receber texto */
  readonly ready: RegExp;
}

const CASES: readonly AgentCase[] = [
  // pasta do repositório: já confiável para o Claude Code (sem aviso de confiança e sem gravar na configuração dele)
  { name: "Claude Code", command: `Set-Location ${REPO}; claude --model haiku`, ready: /\?forshortcuts|Try"|shift\+tab|bypasspermissions|automodeon/i },
  // pasta pessoal: a única já confiável para o Codex; somente leitura e sem pedir aprovação: o prompt não usa ferramentas
  { name: "Codex", command: "Set-Location C:/Users/kaues; codex --sandbox read-only --ask-for-approval never", ready: /Askcodextodoanything/i },
];

const NL = String.fromCharCode(10);
const PROMPT_PT ="Por favor, explique em duas frases curtas o que é um terminal de computador e para que ele serve.";

describe.skipIf(!enabled)("Language Engine com agente REAL (app real + LM Studio real)", () => {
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

  for (const ag of CASES) {
    it(`${ag.name}: pergunta em português chega em inglês, a resposta volta em português e "ver original" mostra o inglês`, { timeout: 600_000 }, async () => {
      // só os casos com a tradução LIGADA precisam do LM Studio; os casos "desligada" rodam sem ele
      expect(await lmUp(), `LM Studio fora do ar em ${LM}`).toBe(true);
      const { page } = running;
      await createWorkspace(page, `Real ${ag.name}`);
      const wsId = await page.evaluate(() => (window as unknown as { __currentWorkspaceId: string }).__currentWorkspaceId);

      // Language Engine ligado: usuário em português, agentes em inglês, tradução pelo LM Studio local, mostrar original
      const set = await invoke(page, "language.settings.set", {
        settings: {
          enabled: true, userLang: "pt", defaultAgentLang: "en", showOriginal: true, verifyTranslation: "suspicious",
          provider: { kind: "lmstudio", baseUrl: LM, model: MODEL },
        },
      });
      expect(set.ok).toBe(true);
      // a interface lê as configurações de novo ao abrir a aba Idioma; força a leitura agora
      await page.evaluate(() => (window as unknown as { calixto: { invoke(m: string, p: unknown): Promise<unknown> } }).calixto.invoke("language.settings.get", {}));

      // agente em modo chat, com o agente real rodando dentro do terminal dele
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

      const termId = async (): Promise<string> => {
        const r = await invoke(page, "terminal.list", { workspaceId: wsId });
        return r.ok ? ((r.result as Array<{ id: string }>)[0]?.id ?? "") : "";
      };
      const screenText = async (): Promise<string> => {
        const id = await termId();
        if (!id) return "";
        const r = await invoke(page, "terminal.screen", { workspaceId: wsId, terminalId: id });
        return r.ok ? (r.result as { lines: string[] }).lines.join("\n").replace(/\s+/g, "") : "";
      };
      const until = async (fn: () => Promise<boolean>, ms: number, label: string) => {
        const end = Date.now() + ms;
        while (Date.now() < end) {
          if (await fn()) return;
          await page.waitForTimeout(1000);
        }
        throw new Error(`timeout: ${label}\n--- tela ---\n${(await screenText()).slice(-1200)}`);
      };

      await until(async () => ag.ready.test(await screenText()), 90_000, `${ag.name} pronto`);
      // espera a tela ficar PARADA por 6 s: um agente de tela cheia ainda iniciando pode descartar o Enter (visto no Codex:
      // o texto ficava na caixa de entrada, sem ser enviado, quando mandado 3 s depois do primeiro desenho da tela)
      let last = "";
      let still = 0;
      await until(async () => {
        const s = await screenText();
        still = s === last ? still + 1 : 0;
        last = s;
        return still >= 6;
      }, 90_000, `${ag.name} com a tela parada`);

      const card = page.locator(".canvas-card.chat-mode");
      // CALIXTO_DEMO_SHOTS=<pasta>: grava capturas da janela de TESTE (a cópia isolada do app) para conferência visual
      const demo = process.env["CALIXTO_DEMO_SHOTS"] ?? "";
      const shot = async (n: string) => {
        if (!demo) return;
        mkdirSync(demo, { recursive: true });
        await page.screenshot({ path: join(demo, `${ag.name.replace(/\s+/g, "-")}-${n}.png`) });
      };
      const withDiag = async (fn: () => Promise<unknown>) => {
        try {
          await fn();
        } catch (e) {
          const bubbles = await card.locator(".chat-bubble").evaluateAll((els) => els.map((x) => `[${x.className.replace("chat-bubble ", "")}] ${(x.textContent ?? "").slice(0, 400)}`));
          const terms = await invoke(page, "terminal.list", { workspaceId: wsId });
          process.stdout.write(["DIAG erro: " + String((e as Error).message).split(NL)[0], "DIAG terminais: " + JSON.stringify(terms.ok ? terms.result : terms).slice(0, 600)].join(NL) + NL);
          const m = await invoke(page, "language.metrics", {});
          process.stdout.write(["DIAG bolhas:", ...bubbles, "DIAG métricas: " + JSON.stringify(m.ok ? m.result : m), "DIAG tela:", (await screenText()).slice(-900)].join(NL) + NL);
          throw e;
        }
      };
      // conversa pelo chat do app
      await card.locator(".chat-input").fill(PROMPT_PT);
      await card.locator(".chat-input").press("Enter");

      // 1) ENTRADA: o agente real recebeu INGLÊS, não o português digitado
      await until(async () => (await screenText()).length > 0 && !/^$/.test(await screenText()), 30_000, "tela com conteúdo");
      const mine = card.locator(".chat-bubble.chat-user").first();
      await mine.waitFor({ timeout: 10_000 });
      // o botão "ver o que foi enviado ao agente" só existe quando o motor traduziu o pedido
      await withDiag(() => card.locator(".chat-bubble.chat-user .chat-orig-btn").first().waitFor({ timeout: 200_000 }));
      const sentBtn = card.locator(".chat-bubble.chat-user .chat-orig-btn").first();
      expect((await sentBtn.textContent())?.trim()).toBe("ver o que foi enviado ao agente");
      expect(await card.locator(".chat-bubble.chat-user .chat-bubble-text").first().textContent()).toBe(PROMPT_PT); // o que você escreveu
      await sentBtn.click();
      await shot("1-o-que-o-agente-recebeu");
      const sent = ((await card.locator(".chat-bubble.chat-user .chat-bubble-text").first().textContent()) ?? "").trim();
      expect(sent).not.toBe(PROMPT_PT);
      expect(sent).toMatch(/terminal/i);
      expect(sent).not.toMatch(/\b(Por favor|explique|computador)\b/i); // nada ficou em português
      // e é esse texto em inglês que está na tela do agente real
      const onScreen = await screenText();
      const probe = sent.replace(/\s+/g, "").slice(0, 24);
      expect(onScreen, "a tela do agente real tem o texto em inglês enviado").toContain(probe);
      expect(onScreen).not.toContain("Porfavor,explique");

      // 2) SAÍDA: a resposta do agente (em inglês) volta traduzida para o português.
      // O tradutor local é não determinístico: se o validador rejeitar a tradução da RESPOSTA, o motor mostra o original e
      // registra um fallback (degrade previsto: nunca bloqueia). Isso não é falha do teste, mas só vale se o fallback foi
      // registrado e não se repete: até 3 tentativas.
      const lastAgent = () => card.locator(".chat-bubble.chat-agent").last();
      let attempts = 0;
      for (;;) {
        attempts++;
        await withDiag(() =>
          page.waitForFunction(() => {
            const all = document.querySelectorAll(".chat-bubble.chat-agent");
            const b = all[all.length - 1];
            return !!b && !b.classList.contains("chat-waiting") && (b.textContent ?? "").trim().length > 1;
          }, undefined, { timeout: 200_000 }),
        );
        if ((await lastAgent().locator(".chat-orig-btn").count()) > 0) break;
        const m = await invoke(page, "language.metrics", {});
        const fallbacks = m.ok ? ((m.result as { snapshot: { fallbacks?: number } }).snapshot.fallbacks ?? 0) : 0;
        process.stdout.write(`[${ag.name}] tentativa ${attempts}: tradução da resposta rejeitada pelo validador (fallbacks=${fallbacks}); mostrou o original` + NL);
        expect(fallbacks, "sem botão só é aceitável se o motor registrou o fallback").toBeGreaterThan(0);
        expect(await lastAgent().textContent(), "no fallback a resposta aparece no idioma do agente").toMatch(/\b(the|a|is|and|to)\b/i);
        expect(attempts, "3 respostas seguidas sem tradução aceita").toBeLessThan(3);
        await card.locator(".chat-input").fill(PROMPT_PT);
        await card.locator(".chat-input").press("Enter");
      }
      const replyBtn = lastAgent().locator(".chat-orig-btn").first();
      if (demo) {
        await sentBtn.click(); // volta a mostrar o que você escreveu
        await shot("2-resposta-traduzida");
      }
      expect((await replyBtn.textContent())?.trim()).toBe("ver original");
      const shown = ((await lastAgent().locator(".chat-bubble-text").first().textContent()) ?? "").trim();
      expect(shown.length).toBeGreaterThan(20);
      expect(shown).toMatch(/\b(terminal|computador|comandos?|usu[áa]rio|interface|texto)\b/i); // português
      expect(shown).not.toMatch(/\b(the|which|that|allows?|computer)\b/i); // não ficou em inglês
      expect(shown).not.toMatch(/[❯›✻]|Brewed|Worked for|for shortcuts/); // nada da interface do agente foi traduzido

      // 3) showOriginal: "ver original" mostra o inglês que o agente escreveu, e volta
      await replyBtn.click();
      await shot("3-resposta-original");
      const original =((await lastAgent().locator(".chat-bubble-text").first().textContent()) ?? "").trim();
      expect(original).not.toBe(shown);
      expect(original).toMatch(/\b(the|a|is|and|to)\b/i);
      process.stdout.write(
        [`[${ag.name}] EVIDÊNCIA`, `  você escreveu : ${PROMPT_PT}`, `  agente recebeu: ${sent}`, `  agente disse  : ${JSON.stringify(original.slice(0, 700))}`, `  chat mostra   : ${JSON.stringify(shown.slice(0, 700))}`].join("\n") + "\n",
      );
      expect((await replyBtn.textContent())?.trim()).toBe("ver tradução");
      await replyBtn.click();
      expect(((await lastAgent().locator(".chat-bubble-text").first().textContent()) ?? "").trim()).toBe(shown);
    });

    // Com a tradução DESLIGADA (padrão) o agente real recebe exatamente o que foi escrito: o motor não pode mexer no terminal.
    it(`${ag.name}: com a tradução desligada o agente recebe o texto como foi escrito e não aparece botão de original`, { timeout: 300_000 }, async () => {
      const { page } = running;
      await createWorkspace(page, `Desligado ${ag.name}`);
      const wsId = await page.evaluate(() => (window as unknown as { __currentWorkspaceId: string }).__currentWorkspaceId);
      const st = await invoke(page, "language.settings.get", {});
      expect(st.ok && (st.result as { settings: { enabled: boolean } }).settings.enabled).toBe(false); // padrão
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
      await card.locator(".chat-input").fill(PROMPT_PT);
      await card.locator(".chat-input").press("Enter");
      // a resposta chega (qualquer idioma) e NÃO existe nenhum botão de original/tradução
      await page.waitForFunction(() => {
        const all = document.querySelectorAll(".chat-bubble.chat-agent");
        const b = all[all.length - 1];
        return !!b && !b.classList.contains("chat-waiting") && (b.textContent ?? "").trim().length > 20;
      }, undefined, { timeout: 200_000 });
      expect(await card.locator(".chat-orig-btn").count()).toBe(0);
      const demoOff = process.env["CALIXTO_DEMO_SHOTS"] ?? "";
      if (demoOff) {
        mkdirSync(demoOff, { recursive: true });
        await page.screenshot({ path: join(demoOff, `${ag.name.replace(/\s+/g, "-")}-sem-traducao.png`) });
      }
      expect(((await card.locator(".chat-bubble.chat-user").first().textContent()) ?? "").trim()).toBe(PROMPT_PT);
      // o agente real recebeu o PORTUGUÊS digitado, sem tradução
      expect(await screenText(), "o texto em português está na tela do agente real").toContain("Porfavor,explique");
      // e o motor nem foi chamado
      const m = await invoke(page, "language.metrics", {});
      expect(m.ok && (m.result as { snapshot: { translations: number; events: number } }).snapshot.events).toBe(0);
    });
  }
});
