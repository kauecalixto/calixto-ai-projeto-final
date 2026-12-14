import { afterEach, describe, expect, it } from "vitest";
import { getLanguageSettingsJson, setLanguageSettingsJson, ValidationError } from "../src/index.ts";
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

describe("configurações do Language Engine no banco", () => {
  it("começa vazio, grava, substitui e continua sendo uma linha só", () => {
    const { ctx } = fresh();
    expect(getLanguageSettingsJson(ctx)).toBeNull();
    setLanguageSettingsJson(ctx, JSON.stringify({ userLang: "pt" }));
    setLanguageSettingsJson(ctx, JSON.stringify({ userLang: "es" }));
    expect(JSON.parse(getLanguageSettingsJson(ctx)!)).toEqual({ userLang: "es" });
    expect((ctx.db.prepare("SELECT COUNT(*) AS n FROM language_settings").get() as { n: number }).n).toBe(1);
  });

  it("recusa JSON inválido, não-objeto e tamanho excessivo, sem apagar o que já havia", () => {
    const { ctx } = fresh();
    setLanguageSettingsJson(ctx, JSON.stringify({ ok: true }));
    for (const bad of ["{nao é json", "[1,2]", "42", "null", JSON.stringify({ x: "a".repeat(70_000) })]) {
      expect(() => setLanguageSettingsJson(ctx, bad), bad.slice(0, 20)).toThrow(ValidationError);
    }
    expect(JSON.parse(getLanguageSettingsJson(ctx)!)).toEqual({ ok: true });
  });

  it("sobrevive a fechar e reabrir o banco", async () => {
    const s = fresh();
    setLanguageSettingsJson(s.ctx, JSON.stringify({ userLang: "ja" }));
    s.ctx.db.close();
    const { openDatabase, createContext } = await import("../src/index.ts");
    const db = openDatabase(s.path);
    expect(JSON.parse(getLanguageSettingsJson(createContext(db))!)).toEqual({ userLang: "ja" });
    db.close();
  });
});
