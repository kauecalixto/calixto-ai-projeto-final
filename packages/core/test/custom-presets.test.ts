import { afterEach, describe, expect, it } from "vitest";
import {
  createCustomPreset, deleteCustomPreset, listCustomPresets, PRESET_LIMITS, NotFoundError, ValidationError,
} from "../src/index.ts";
import { makeStore, type TestStore } from "./helpers.ts";

const stores: TestStore[] = [];
afterEach(() => {
  while (stores.length) stores.pop()!.cleanup();
});
const fresh = () => {
  const s = makeStore();
  stores.push(s);
  return s;
};

describe("Presets de agente criados pelo usuário", () => {
  it("cria, lista (mais novo primeiro) e apaga", () => {
    const { ctx } = fresh();
    const a = createCustomPreset(ctx, { name: "Meu script", executable: "python", args: ["-u", "bot.py"] });
    const b = createCustomPreset(ctx, { name: "Outro", description: "Descrição", executable: "C:/tools/x.exe" });
    expect(a.id.startsWith("custom-")).toBe(true);
    expect(a.args).toEqual(["-u", "bot.py"]);
    expect(a.description).toBe("Preset personalizado");
    expect(b.description).toBe("Descrição");
    expect(listCustomPresets(ctx).map((p) => p.name)).toEqual(["Outro", "Meu script"]);
    deleteCustomPreset(ctx, a.id);
    expect(listCustomPresets(ctx).map((p) => p.name)).toEqual(["Outro"]);
  });

  it("recusa nome vazio e executável vazio", () => {
    const { ctx } = fresh();
    expect(() => createCustomPreset(ctx, { name: "  ", executable: "node" })).toThrow(ValidationError);
    expect(() => createCustomPreset(ctx, { name: "x", executable: "   " })).toThrow(ValidationError);
    expect(listCustomPresets(ctx)).toEqual([]);
  });

  it("recusa executável com espaço, metacaractere de shell ou '..' (nada de segundo comando)", () => {
    const { ctx } = fresh();
    for (const bad of ["node; calc", "node && calc", "a b", "node|x", "$(calc)", "`calc`", "node>out", "a\nb", "../x.exe", "..\\x.exe", "x\"y"]) {
      expect(() => createCustomPreset(ctx, { name: "x", executable: bad }), bad).toThrow(ValidationError);
    }
    expect(listCustomPresets(ctx)).toEqual([]);
  });

  it("recusa argumentos com metacaractere, aspas, quebra de linha ou muito longos", () => {
    const { ctx } = fresh();
    for (const bad of ["a;b", "a&b", "a|b", "$(x)", "`x`", "a>b", "%PATH%", "a\"b", "a'b", "a\nb", "a\u0000b", "x".repeat(PRESET_LIMITS.maxArgLength + 1)]) {
      expect(() => createCustomPreset(ctx, { name: "x", executable: "node", args: [bad] }), JSON.stringify(bad)).toThrow(ValidationError);
    }
    expect(() => createCustomPreset(ctx, { name: "x", executable: "node", args: Array(PRESET_LIMITS.maxArgs + 1).fill("a") })).toThrow(ValidationError);
    expect(listCustomPresets(ctx)).toEqual([]);
  });

  it("aceita argumentos normais (flags, caminhos, números)", () => {
    const { ctx } = fresh();
    const p = createCustomPreset(ctx, { name: "ok", executable: "node", args: ["--max-old-space-size=4096", "C:/proj/app.js", "-v", "3"] });
    expect(p.args).toHaveLength(4);
  });

  it("limita a quantidade de presets", () => {
    const { ctx } = fresh();
    for (let i = 0; i < PRESET_LIMITS.maxPresets; i++) createCustomPreset(ctx, { name: `p${i}`, executable: "node" });
    expect(() => createCustomPreset(ctx, { name: "extra", executable: "node" })).toThrow(ValidationError);
  });

  it("apagar preset inexistente dá erro de não encontrado", () => {
    const { ctx } = fresh();
    expect(() => deleteCustomPreset(ctx, "custom-nao-existe")).toThrow(NotFoundError);
  });

  it("linha com args corrompidos não derruba a lista", () => {
    const { ctx } = fresh();
    const p = createCustomPreset(ctx, { name: "x", executable: "node", args: ["a"] });
    ctx.db.prepare("UPDATE custom_preset SET args_json = ? WHERE id = ?").run("{nao é json", p.id);
    expect(listCustomPresets(ctx)[0]!.args).toEqual([]);
  });

  it("os presets sobrevivem a fechar e reabrir o banco", async () => {
    const s = fresh();
    createCustomPreset(s.ctx, { name: "Persistente", executable: "node", args: ["x.js"] });
    s.ctx.db.close();
    const { openDatabase, createContext } = await import("../src/index.ts");
    const db = openDatabase(s.path);
    const list = listCustomPresets(createContext(db));
    expect(list.map((p) => p.name)).toEqual(["Persistente"]);
    expect(list[0]!.args).toEqual(["x.js"]);
    db.close();
  });
});
