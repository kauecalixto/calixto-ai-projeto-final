import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { summarizeUsage } from "../src/usage.ts";

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const NOW = Date.parse("2026-10-26T12:00:00.000Z");
const hoursAgo = (h: number) => new Date(NOW - h * 3600_000).toISOString();

function fakeHome(): string {
  const home = mkdtempSync(join(tmpdir(), "calixto-usage-"));
  dirs.push(home);
  return home;
}
const claudeLine = (id: string, at: string, usage: Record<string, number>) =>
  JSON.stringify({ timestamp: at, requestId: `req-${id}`, message: { id, usage }, content: "TEXTO-SECRETO-DA-CONVERSA" });

describe("consumo dos agentes (somente arquivos locais, sem conteúdo)", () => {
  it("Claude: soma entrada+saída+criação de cache, ignora leitura de cache, deduplica streaming e acha o pico", async () => {
    const home = fakeHome();
    const proj = join(home, ".claude", "projects", "p1");
    mkdirSync(proj, { recursive: true });
    const lines = [
      claudeLine("a", hoursAgo(1), { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 100, cache_read_input_tokens: 99999 }), // 115
      claudeLine("a", hoursAgo(1), { input_tokens: 10, output_tokens: 20, cache_creation_input_tokens: 100, cache_read_input_tokens: 99999 }), // duplicata maior: 130
      claudeLine("b", hoursAgo(2), { input_tokens: 70, output_tokens: 0 }), // 70
      claudeLine("c", hoursAgo(30), { input_tokens: 1000, output_tokens: 0 }), // fora da janela de 5 h, dentro da semana
      claudeLine("d", hoursAgo(24 * 9), { input_tokens: 5000, output_tokens: 0 }), // fora da semana
      "linha que não é json",
    ];
    writeFileSync(join(proj, "s.jsonl"), lines.join("\n"));

    const s = await summarizeUsage({ home, now: NOW });
    const c = s.providers.find((p) => p.id === "claude")!;
    expect(c).toMatchObject({ available: true, unit: "tokens", recent: 200, messages: 2, week: 1200, peak: 1000 });
    // janela atual (200) ÷ pico semanal (1000, a mensagem de 30 h atrás) = 20 %
    expect(c.percent).toBe(20);
    expect(c.percentBasis).toBe("peak");
    expect(c.lastActivity).toBe(hoursAgo(1));
    // nunca vaza conteúdo
    expect(JSON.stringify(s)).not.toContain("TEXTO-SECRETO");
  });

  it("provedor sem pasta de dados fica indisponível, sem erro", async () => {
    const s = await summarizeUsage({ home: fakeHome(), now: NOW });
    expect(s.providers.map((p) => [p.id, p.available])).toEqual([["claude", false], ["codex", false], ["antigravity", false]]);
    expect(s.providers.every((p) => p.percent === null)).toBe(true);
  });

  it("Codex usa a porcentagem da própria CLI quando existe; Antigravity conta sessões só pela data do arquivo", async () => {
    const home = fakeHome();
    const rollout = join(home, ".codex", "sessions", "2026", "10", "26", "rollout-x.jsonl");
    mkdirSync(join(home, ".codex", "sessions", "2026", "10", "26"), { recursive: true });
    writeFileSync(rollout, JSON.stringify({ payload: { rate_limits: { primary: { used_percent: 37.4 } } } }) + "\n");
    utimesSync(rollout, new Date(NOW - 600_000), new Date(NOW - 600_000));

    const brain = join(home, ".gemini", "antigravity-cli", "brain");
    for (const [name, h] of [["s1", 1], ["s2", 3], ["s3", 40]] as const) {
      const logs = join(brain, name, ".system_generated", "logs");
      mkdirSync(logs, { recursive: true });
      const f = join(logs, "transcript.jsonl");
      writeFileSync(f, "CONTEUDO-SECRETO\n");
      utimesSync(f, new Date(NOW - h * 3600_000), new Date(NOW - h * 3600_000));
    }

    const s = await summarizeUsage({ home, now: NOW });
    const codex = s.providers.find((p) => p.id === "codex")!;
    expect(codex).toMatchObject({ available: true, unit: "sessions", percent: 37, percentBasis: "cli" });
    const agy = s.providers.find((p) => p.id === "antigravity")!;
    expect(agy).toMatchObject({ available: true, unit: "sessions", recent: 2, week: 3, peak: 2, percent: 100, percentBasis: "peak" });
    expect(JSON.stringify(s)).not.toContain("SECRETO");
  });

  describe("WSL: o consumo está no perfil do Windows, não na pasta pessoal do Linux", () => {
    function windowsUsers(): string {
      const d = fakeHome();
      mkdirSync(join(d, "Public"), { recursive: true }); // perfil de sistema: nunca é lido
      mkdirSync(join(d, "Default", ".claude", "projects", "x"), { recursive: true });
      writeFileSync(join(d, "Default", ".claude", "projects", "x", "s.jsonl"), claudeLine("zz", hoursAgo(1), { input_tokens: 999999 }));
      return d;
    }
    const withClaude = (home: string, id: string, tokens: number) => {
      const proj = join(home, ".claude", "projects", "p");
      mkdirSync(proj, { recursive: true });
      writeFileSync(join(proj, `${id}.jsonl`), claudeLine(id, hoursAgo(1), { input_tokens: tokens }));
    };

    it("pasta do Linux vazia + perfil do Windows com dados: o consumo aparece", async () => {
      const users = windowsUsers();
      withClaude(join(users, "kaues"), "w1", 300);
      const s = await summarizeUsage({ home: fakeHome(), now: NOW, windowsUsersDir: users });
      expect(s.providers.find((p) => p.id === "claude")).toMatchObject({ available: true, recent: 300, messages: 1 });
    });

    it("soma as duas pastas quando as duas têm dados, e ignora perfis de sistema (Default, Public)", async () => {
      const users = windowsUsers();
      withClaude(join(users, "kaues"), "w1", 300);
      const linux = fakeHome();
      withClaude(linux, "l1", 50);
      const s = await summarizeUsage({ home: linux, now: NOW, windowsUsersDir: users });
      const c = s.providers.find((p) => p.id === "claude")!;
      expect(c).toMatchObject({ recent: 350, messages: 2 }); // 300 + 50; os 999999 do perfil "Default" ficam de fora
    });

    it("sem windowsUsersDir (ou null) só olha a pasta passada: nada do Windows entra", async () => {
      const users = windowsUsers();
      withClaude(join(users, "kaues"), "w1", 300);
      const s = await summarizeUsage({ home: fakeHome(), now: NOW, windowsUsersDir: null });
      expect(s.providers.find((p) => p.id === "claude")!.available).toBe(false);
      const s2 = await summarizeUsage({ home: fakeHome(), now: NOW });
      expect(s2.providers.find((p) => p.id === "claude")!.available).toBe(false);
    });

    it("pasta dos perfis que não existe não dá erro", async () => {
      const s = await summarizeUsage({ home: fakeHome(), now: NOW, windowsUsersDir: join(fakeHome(), "nao-existe") });
      expect(s.providers.every((p) => !p.available)).toBe(true);
    });
  });
});
