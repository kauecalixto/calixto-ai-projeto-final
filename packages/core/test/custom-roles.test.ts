import { afterEach, describe, expect, it } from "vitest";
import { createCustomRole, deleteCustomRole, listCustomRoles, NotFoundError, ValidationError } from "../src/index.ts";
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

describe("Responsabilidades (papéis) criadas pelo usuário", () => {
  it("cria, lista (mais nova primeiro) e apaga", () => {
    const { ctx } = fresh();
    const a = createCustomRole(ctx, { name: "Revisão de segurança", systemPrompt: "Procure vulnerabilidades." });
    const b = createCustomRole(ctx, { name: "QA visual", description: "Confere a interface" });
    expect(a.id.startsWith("custom-")).toBe(true);
    expect(a.description).toBe("Procure vulnerabilidades.");
    expect(b.description).toBe("Confere a interface");
    expect(listCustomRoles(ctx).map((r) => r.name)).toEqual(["QA visual", "Revisão de segurança"]);
    deleteCustomRole(ctx, a.id);
    expect(listCustomRoles(ctx).map((r) => r.name)).toEqual(["QA visual"]);
  });

  it("recusa nome vazio e apagar papel inexistente", () => {
    const { ctx } = fresh();
    expect(() => createCustomRole(ctx, { name: "   " })).toThrow(ValidationError);
    expect(() => deleteCustomRole(ctx, "custom-nao-existe")).toThrow(NotFoundError);
  });

  it("os papéis sobrevivem a fechar e reabrir o banco", async () => {
    const s = fresh();
    createCustomRole(s.ctx, { name: "Persistente" });
    s.ctx.db.close();
    const { openDatabase, createContext } = await import("../src/index.ts");
    const db = openDatabase(s.path);
    expect(listCustomRoles(createContext(db)).map((r) => r.name)).toEqual(["Persistente"]);
    db.close();
  });
});
