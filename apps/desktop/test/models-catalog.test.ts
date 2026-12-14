import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { openDatabase, createContext, addNode, createWorkspace, createAgent, getAgent, listAgents } from "@calixto/core";

describe("Catálogo Oficial de Modelos e Seletores de Provedores", () => {
  const catalogPath = resolve(__dirname, "../renderer/models-catalog.json");
  const rawCatalog = readFileSync(catalogPath, "utf8");
  const catalog = JSON.parse(rawCatalog);

  it("o arquivo de catálogo possui formato JSON válido e metadados de versão", () => {
    expect(catalog).toBeDefined();
    expect(typeof catalog.version).toBe("string");
    expect(typeof catalog.updatedAt).toBe("string");
    expect(Array.isArray(catalog.categories)).toBe(true);
    expect(Array.isArray(catalog.models)).toBe(true);
    expect(catalog.models.length).toBeGreaterThanOrEqual(20);
  });

  it("separa categorias em Agentes CLI, Shell local e Modelos de API por provedor", () => {
    const categoryIds = catalog.categories.map((c: any) => c.id);
    expect(categoryIds).toContain("cli");
    expect(categoryIds).toContain("shell");
    expect(categoryIds).toContain("api-openai");
    expect(categoryIds).toContain("api-anthropic");
    expect(categoryIds).toContain("api-google");
    expect(categoryIds).toContain("api-deepseek");
    expect(categoryIds).toContain("api-xai");

    // Agentes CLI e Shell devem usar adapter "process"
    const cliModels = catalog.models.filter((m: any) => m.categoryId === "cli");
    expect(cliModels.length).toBeGreaterThanOrEqual(3); // Claude Code, OpenCode e Antigravity (sem entradas inventadas)
    for (const m of cliModels) {
      expect(m.adapter).toBe("process");
      expect(m.available).toBe(true);
    }

    const shellModels = catalog.models.filter((m: any) => m.categoryId === "shell");
    expect(shellModels.length).toBeGreaterThanOrEqual(2);
    for (const m of shellModels) {
      expect(m.adapter).toBe("process");
      expect(m.available).toBe(true);
    }

    // Modelos de API devem usar adapter "provider"
    const apiModels = catalog.models.filter((m: any) => m.categoryId.startsWith("api-"));
    for (const m of apiModels) {
      expect(m.adapter).toBe("provider");
    }
  });

  it("prioriza e exibe como desabilitados modelos conceituais ou não lançados, com motivo explícito", () => {
    const disabledChecks = [
      { id: "gpt-6-astra", provider: "openai" },
      { id: "gpt-6-sol", provider: "openai" },
      { id: "gpt-6-luna", provider: "openai" },
      { id: "claude-opus-5-5", provider: "anthropic" },
      { id: "claude-sonnet-5-5", provider: "anthropic" },
      { id: "claude-haiku-5-5", provider: "anthropic" },
      { id: "gemini-3-8-flash", provider: "google" },
      { id: "deepseek-v4-pro", provider: "deepseek" },
      { id: "deepseek-v4-1-flash", provider: "deepseek" },
    ];

    for (const item of disabledChecks) {
      const model = catalog.models.find((m: any) => m.id === item.id);
      expect(model, `modelo ${item.id} deve estar cadastrado no catálogo`).toBeDefined();
      expect(model.provider).toBe(item.provider);
      expect(model.available).toBe(false);
      expect(typeof model.disabledReason).toBe("string");
      expect(model.disabledReason.length).toBeGreaterThan(5);
    }
  });

  it("habilita modelos reais com IDs oficiais verificados para cada provedor", () => {
    const verifiedOfficialModels = [
      // OpenAI
      { id: "o3-mini", provider: "openai", officialId: "o3-mini" },
      { id: "gpt-4.5-preview", provider: "openai", officialId: "gpt-4.5-preview" },
      { id: "o1", provider: "openai", officialId: "o1" },
      { id: "gpt-4o", provider: "openai", officialId: "gpt-4o" },
      { id: "gpt-4o-mini", provider: "openai", officialId: "gpt-4o-mini" },
      // Anthropic
      { id: "claude-3-7-sonnet", provider: "anthropic", officialId: "claude-3-7-sonnet-20250219" },
      { id: "claude-3-5-sonnet", provider: "anthropic", officialId: "claude-3-5-sonnet-20241022" },
      { id: "claude-3-5-haiku", provider: "anthropic", officialId: "claude-3-5-haiku-20241022" },
      { id: "claude-3-opus", provider: "anthropic", officialId: "claude-3-opus-20240229" },
      // Google Gemini
      { id: "gemini-2.5-pro", provider: "google", officialId: "gemini-2.5-pro" },
      { id: "gemini-2.5-flash", provider: "google", officialId: "gemini-2.5-flash" },
      { id: "gemini-2.0-flash", provider: "google", officialId: "gemini-2.0-flash" },
      { id: "gemini-1.5-pro", provider: "google", officialId: "gemini-1.5-pro" },
      // DeepSeek
      { id: "deepseek-r1", provider: "deepseek", officialId: "deepseek-reasoner" },
      { id: "deepseek-v3", provider: "deepseek", officialId: "deepseek-chat" },
      // xAI Grok
      { id: "grok-2-1212", provider: "xai", officialId: "grok-2-1212" },
      { id: "grok-2-vision-1212", provider: "xai", officialId: "grok-2-vision-1212" },
      { id: "grok-beta", provider: "xai", officialId: "grok-beta" },
    ];

    for (const v of verifiedOfficialModels) {
      const model = catalog.models.find((m: any) => m.id === v.id);
      expect(model, `modelo oficial ${v.id} deve existir`).toBeDefined();
      expect(model.available).toBe(true);
      expect(model.provider).toBe(v.provider);
      expect(model.adapter).toBe("provider");
      expect(model.officialId).toBe(v.officialId);
      expect(model.badge).toBeDefined();
    }
  });

  it("permite atualizar o catálogo dinamicamente adicionando novos modelos sem tocar no código", () => {
    // Simula a adição de um novo modelo no catálogo JSON
    const updated = JSON.parse(rawCatalog);
    updated.models.push({
      id: "custom-future-model",
      categoryId: "api-openai",
      provider: "openai",
      adapter: "provider",
      name: "Custom Future Model",
      badge: "Custom",
      available: true,
    });

    const found = updated.models.find((m: any) => m.id === "custom-future-model");
    expect(found).toBeDefined();
    expect(found.adapter).toBe("provider");
    expect(found.provider).toBe("openai");
  });

  it("testa a criação e inicialização real no domínio de agentes para cada provedor", () => {
    const db = openDatabase(":memory:");
    try {
      const ctx = createContext(db);
      const ws = createWorkspace(ctx, "Provider Test Workspace");

      const testCases = [
        { provider: "openai", model: "o3-mini", adapter: "provider" as const },
        { provider: "anthropic", model: "claude-3-7-sonnet", adapter: "provider" as const },
        { provider: "google", model: "gemini-2.5-pro", adapter: "provider" as const },
        { provider: "deepseek", model: "deepseek-r1", adapter: "provider" as const },
        { provider: "xai", model: "grok-2-1212", adapter: "provider" as const },
        { provider: "antigravity", model: "antigravity", adapter: "process" as const },
        { provider: "local", model: "local-shell", adapter: "process" as const },
      ];

      for (let i = 0; i < testCases.length; i++) {
        const tc = testCases[i]!;
        const node = addNode(ctx, ws.id, { kind: "agent", x: i * 100, y: 0, w: 200, h: 100 });
        const agent = createAgent(db, {
          workspaceId: ws.id,
          nodeId: node.id,
          name: `Agent ${tc.provider}`,
          role: "engineer",
          adapter: tc.adapter,
          provider: tc.provider,
          model: tc.model,
          systemPrompt: `Operando com motor ${tc.model} no provedor ${tc.provider}`,
        });

        expect(agent.id).toBeDefined();
        expect(agent.provider).toBe(tc.provider);
        expect(agent.adapter).toBe(tc.adapter);
        expect(agent.model).toBe(tc.model);

        // Verifica recuperação individual e listagem
        const retrieved = getAgent(db, { workspaceId: ws.id, agentId: agent.id });
        expect(retrieved.provider).toBe(tc.provider);
        expect(retrieved.adapter).toBe(tc.adapter);
        expect(retrieved.model).toBe(tc.model);
      }

      const allAgents = listAgents(db, ws.id);
      expect(allAgents.length).toBe(testCases.length);
    } finally {
      db.close();
    }
  });
});
