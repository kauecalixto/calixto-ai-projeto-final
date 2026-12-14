import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createContext, openDatabase } from "@calixto/core";
import { sanitizeLanguageSettings } from "@calixto/language";
import { AgentsClient } from "@calixto/protocol/client";
import { AgentsDaemon } from "../src/index.ts";

/**
 * Tradução pelos provedores de nuvem (NVIDIA, Groq, Google/Gemini): a chave vem do cofre de contas (a mesma que o
 * Assistente usa), o endereço é fixo por provedor e nada sai sem a permissão "serviço externo".
 */
const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
  delete process.env["CALIXTO_NVIDIA_BASE_URL"];
  delete process.env["CALIXTO_GROQ_BASE_URL"];
  delete process.env["CALIXTO_GOOGLE_BASE_URL"];
  delete process.env["NVIDIA_API_KEY"];
});

const PT = "Corrija o erro de login e não altere o banco de dados.";
const EN = "Fix the login error and do not change the database.";

interface Fake { readonly url: string; readonly calls: Array<{ auth: string; model: string; path: string; body: Record<string, unknown> }> }
async function startCloud(): Promise<Fake> {
  const calls: Fake["calls"] = [];
  const server: Server = createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on("data", (c: Buffer) => parts.push(c));
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      if (req.url?.endsWith("/models")) return void res.end(JSON.stringify({ data: [{ id: "m" }] }));
      const body = JSON.parse(Buffer.concat(parts).toString("utf8")) as { model: string; messages: Array<{ role: string; content: string }> };
      calls.push({ auth: String(req.headers.authorization ?? ""), model: body.model, path: req.url ?? "", body: body as unknown as Record<string, unknown> });
      const user = body.messages.filter((m) => m.role === "user").pop()?.content ?? "";
      res.end(JSON.stringify({ choices: [{ message: { content: user.includes(PT) ? user.split(PT).join(EN) : user } }], usage: { total_tokens: 7 } }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  cleanups.push(() => new Promise<void>((r) => server.close(() => r())));
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`, calls };
}

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), "calixto-cloud-"));
  const db = openDatabase(join(dir, "t.db"));
  const token = randomBytes(32).toString("hex");
  const daemon = new AgentsDaemon({ ctx: createContext(db), token });
  const ui = await AgentsClient.connect(await daemon.listen(), token);
  cleanups.push(async () => {
    ui.close();
    await daemon.close();
    try { db.close(); } catch { /* ignore */ }
    rmSync(dir, { recursive: true, force: true });
  });
  const configure = (provider: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    ui.request("language.settings.set", { settings: { enabled: true, provider, ...extra } });
  const preview = (text = PT) => ui.request("language.preview", { text, agentName: "Worker" });
  const saveKey = (provider: string, apiKey: string) => ui.request("account.create", { name: "Assistente", provider, authType: "api_key", apiKey, active: true });
  return { ui, configure, preview, saveKey };
}

describe("configurações: provedores de nuvem da tradução", () => {
  it("o endereço é FIXO por provedor (ignora o que vier da tela) e o modelo padrão é o do provedor", () => {
    const s = sanitizeLanguageSettings({ provider: { kind: "groq", baseUrl: "http://evil.example/v1", model: "" } });
    expect(s.provider.kind).toBe("groq");
    expect(s.provider.baseUrl).toBe("https://api.groq.com/openai/v1");
    expect(s.provider.model).toBe("llama-3.1-8b-instant");
    expect(sanitizeLanguageSettings({ provider: { kind: "google" } }).provider.baseUrl).toBe("https://generativelanguage.googleapis.com/v1beta/openai");
    expect(sanitizeLanguageSettings({ provider: { kind: "nvidia" } }).provider.baseUrl).toBe("https://integrate.api.nvidia.com/v1");
  });

  it("trocar de provedor não herda o modelo do anterior; o modelo escolhido pelo usuário é mantido", () => {
    const nvidia = sanitizeLanguageSettings({ provider: { kind: "nvidia" } });
    const groq = sanitizeLanguageSettings({ provider: { kind: "groq" } }, nvidia);
    expect(groq.provider.model).toBe("llama-3.1-8b-instant");
    const custom = sanitizeLanguageSettings({ provider: { kind: "groq", model: "llama-3.3-70b-versatile" } }, nvidia);
    expect(custom.provider.model).toBe("llama-3.3-70b-versatile");
  });
});

describe("tradução pelo daemon com NVIDIA, Groq e Google (servidor HTTP real no lugar da nuvem)", () => {
  it.each([["nvidia", "NVIDIA"], ["groq", "GROQ"], ["google", "GOOGLE"]])(
    "%s: traduz usando a chave do cofre, no endereço do provedor e com o modelo configurado",
    async (kind, env) => {
      const cloud = await startCloud();
      process.env[`CALIXTO_${env}_BASE_URL`] = cloud.url;
      const s = await setup();
      await s.saveKey(kind, `chave-${kind}-segredo-123456`);
      await s.configure({ kind, allowExternal: true, model: "modelo-x" });
      const p = await s.preview();
      expect(p.result).toMatchObject({ translated: true, text: EN, from: "pt", to: "en" });
      expect(cloud.calls.at(-1)).toMatchObject({ auth: `Bearer chave-${kind}-segredo-123456`, model: "modelo-x", path: "/v1/chat/completions" });
    },
    30_000,
  );

  it("NVIDIA: pede resposta SEM raciocínio (tradução rápida); Groq e Google não recebem esse campo", async () => {
    for (const [kind, env] of [["nvidia", "NVIDIA"], ["groq", "GROQ"], ["google", "GOOGLE"]] as const) {
      const cloud = await startCloud();
      process.env[`CALIXTO_${env}_BASE_URL`] = cloud.url;
      const s = await setup();
      await s.saveKey(kind, `chave-${kind}-123456`);
      await s.configure({ kind, allowExternal: true });
      await s.preview();
      const body = cloud.calls.at(-1)!.body;
      if (kind === "nvidia") expect(body["chat_template_kwargs"]).toEqual({ enable_thinking: false });
      else expect(body).not.toHaveProperty("chat_template_kwargs");
    }
  }, 60_000);

  it("sem a permissão 'serviço externo' nada sai, mesmo com chave", async () => {
    const cloud = await startCloud();
    process.env["CALIXTO_NVIDIA_BASE_URL"] = cloud.url;
    const s = await setup();
    await s.saveKey("nvidia", "chave-nvidia-123456");
    await s.configure({ kind: "nvidia", allowExternal: false });
    const p = await s.preview();
    expect(p.result).toMatchObject({ translated: false });
    expect(cloud.calls).toHaveLength(0);
  });

  it("projeto privado nunca usa a nuvem, mesmo autorizada", async () => {
    const cloud = await startCloud();
    process.env["CALIXTO_NVIDIA_BASE_URL"] = cloud.url;
    const s = await setup();
    await s.saveKey("nvidia", "chave-nvidia-123456");
    await s.configure({ kind: "nvidia", allowExternal: true }, { privateProject: true });
    expect((await s.preview()).result).toMatchObject({ translated: false });
    expect(cloud.calls).toHaveLength(0);
  });

  it("sem chave nenhuma o provedor fica desligado: nada é enviado e o app segue", async () => {
    const cloud = await startCloud();
    process.env["CALIXTO_NVIDIA_BASE_URL"] = cloud.url;
    const s = await setup();
    await s.configure({ kind: "nvidia", allowExternal: true });
    expect((await s.preview()).result).toMatchObject({ translated: false });
    expect(cloud.calls).toHaveLength(0);
  });

  it("trocar a chave no cofre vale na hora (a próxima tradução já usa a nova)", async () => {
    const cloud = await startCloud();
    process.env["CALIXTO_NVIDIA_BASE_URL"] = cloud.url;
    const s = await setup();
    await s.saveKey("nvidia", "chave-antiga-111111");
    await s.configure({ kind: "nvidia", allowExternal: true });
    await s.preview();
    expect(cloud.calls.at(-1)?.auth).toBe("Bearer chave-antiga-111111");
    await s.saveKey("nvidia", "chave-nova-222222");
    await s.preview(`${PT} Obrigado.`); // texto novo: o mesmo texto viria do cache de tradução, sem chamar a nuvem
    expect(cloud.calls.at(-1)?.auth).toBe("Bearer chave-nova-222222");
  });

  it("as configurações guardadas nunca contêm a chave", async () => {
    const s = await setup();
    await s.saveKey("groq", "chave-groq-ultrassecreta-999");
    await s.configure({ kind: "groq", allowExternal: true });
    const got = await s.ui.request("language.settings.get", {});
    expect(JSON.stringify(got)).not.toContain("ultrassecreta");
  });
});
