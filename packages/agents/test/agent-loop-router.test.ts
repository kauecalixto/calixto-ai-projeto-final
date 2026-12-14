import { describe, expect, it } from "vitest";
import { AllModelsExhaustedError, RotatingModelClient, isRotatable } from "../src/loop/index.ts";
import { say, scripted } from "./loop-helpers.ts";

const limit = (msg = "quota exceeded") => Object.assign(new Error(msg), { status: 429 });
const req = { messages: [{ role: "user" as const, content: "oi" }], tools: [] };

describe("rodízio de modelos (cota gratuita acabou -> próximo)", () => {
  it("usa o principal enquanto ele responde", async () => {
    const a = scripted("a", () => say("da a"));
    const b = scripted("b", () => say("da b"));
    const rot = new RotatingModelClient([{ client: a }, { client: b }]);
    expect((await rot.chat(req)).text).toBe("da a");
    expect(b.requests).toHaveLength(0);
    expect(rot.id).toBe("a");
  });

  it("429 no principal joga a MESMA conversa no próximo", async () => {
    const a = scripted("a", () => {
      throw limit();
    });
    const b = scripted("b", () => say("da b"));
    const rot = new RotatingModelClient([{ client: a }, { client: b }]);
    const r = await rot.chat({ messages: [{ role: "user", content: "pergunta importante" }, { role: "assistant", content: "meio da conversa" }], tools: [] });
    expect(r.text).toBe("da b");
    expect(b.requests[0]!.messages.map((m) => m.content)).toEqual(["pergunta importante", "meio da conversa"]);
    expect(rot.id).toBe("b");
  });

  it("o modelo que estourou a cota fica de molho e volta quando o tempo passa", async () => {
    let now = 1_000;
    let aWorks = false;
    const a = scripted("a", () => {
      if (!aWorks) throw limit();
      return say("da a");
    });
    const b = scripted("b", () => say("da b"));
    const rot = new RotatingModelClient([{ client: a, cooldownMs: 60_000 }, { client: b }], () => now);
    expect((await rot.chat(req)).text).toBe("da b");
    expect(a.requests).toHaveLength(1);
    aWorks = true;
    now += 30_000; // ainda de molho: nem tenta
    expect((await rot.chat(req)).text).toBe("da b");
    expect(a.requests).toHaveLength(1);
    now += 31_000; // passou o minuto
    expect((await rot.chat(req)).text).toBe("da a");
    expect(a.requests).toHaveLength(2);
  });

  it("todos sem cota: erro claro com a causa de cada um", async () => {
    const a = scripted("a", () => {
      throw limit("quota a");
    });
    const b = scripted("b", () => {
      throw Object.assign(new Error("boom"), { status: 503 });
    });
    const rot = new RotatingModelClient([{ client: a }, { client: b }]);
    const err = await rot.chat(req).catch((e) => e);
    expect(err).toBeInstanceOf(AllModelsExhaustedError);
    expect(err.message).toContain("a:");
    expect(err.message).toContain("b:");
  });

  it("erro que não é de cota (401, 400) NÃO troca de modelo: sobe para quem chamou", async () => {
    const a = scripted("a", () => {
      throw Object.assign(new Error("chave inválida"), { status: 401 });
    });
    const b = scripted("b", () => say("da b"));
    const rot = new RotatingModelClient([{ client: a }, { client: b }]);
    await expect(rot.chat(req)).rejects.toThrow("chave inválida");
    expect(b.requests).toHaveLength(0);
  });

  it("isRotatable: 429, 5xx e mensagens de cota; não 400/401/404", () => {
    expect(isRotatable({ status: 429 })).toBe(true);
    expect(isRotatable({ status: 503 })).toBe(true);
    expect(isRotatable(new Error("Rate limit reached"))).toBe(true);
    expect(isRotatable(new Error("You exceeded your current quota"))).toBe(true);
    expect(isRotatable({ status: 400 })).toBe(false);
    expect(isRotatable({ status: 401 })).toBe(false);
    expect(isRotatable({ status: 404 })).toBe(false);
    expect(isRotatable(null)).toBe(false);
  });

  it("sem nenhum modelo, recusa na criação", () => {
    expect(() => new RotatingModelClient([])).toThrow();
  });
});
