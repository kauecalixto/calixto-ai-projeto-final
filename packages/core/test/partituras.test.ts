import { afterEach, describe, expect, it } from "vitest";
import { createPartitura, deletePartitura, listPartituras, NotFoundError, updatePartitura, ValidationError } from "../src/index.ts";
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
const node = (kind: string, x: number) => ({ kind, x, y: 0, w: 300, h: 200, payload: { name: kind } });

describe("Partituras (arranjos salvos do canvas)", () => {
  it("cria, lista, atualiza e apaga", () => {
    const { ctx } = fresh();
    const p = createPartitura(ctx, {
      name: "Time de revisão",
      data: { nodes: [node("agent", 0), node("note", 400)], connections: [{ from: 0, to: 1, kind: "ref", directed: true }] },
    });
    expect(listPartituras(ctx).map((x) => x.name)).toEqual(["Time de revisão"]);
    expect(p.data.nodes).toHaveLength(2);
    expect(p.data.connections[0]).toMatchObject({ from: 0, to: 1, kind: "ref" });

    const up = updatePartitura(ctx, { id: p.id, name: "Time v2", data: { nodes: [node("agent", 0)], connections: [] } });
    expect(up.name).toBe("Time v2");
    expect(up.data.nodes).toHaveLength(1);
    deletePartitura(ctx, p.id);
    expect(listPartituras(ctx)).toEqual([]);
  });

  it("recusa nome vazio, partitura sem elementos e conexão para elemento inexistente", () => {
    const { ctx } = fresh();
    expect(() => createPartitura(ctx, { name: " ", data: { nodes: [node("note", 0)], connections: [] } })).toThrow(ValidationError);
    expect(() => createPartitura(ctx, { name: "x", data: { nodes: [], connections: [] } })).toThrow(ValidationError);
    expect(() => createPartitura(ctx, { name: "x", data: { nodes: [node("note", 0)], connections: [{ from: 0, to: 3, kind: "comm", directed: true }] } })).toThrow(ValidationError);
    expect(() => createPartitura(ctx, { name: "x", data: { nodes: [node("note", 0), node("note", 1)], connections: [{ from: 1, to: 1, kind: "comm", directed: true }] } })).toThrow(ValidationError);
    expect(() => deletePartitura(ctx, "nao-existe")).toThrow(NotFoundError);
  });
});
