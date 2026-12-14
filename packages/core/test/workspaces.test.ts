import { afterEach, describe, expect, it } from "vitest";
import {
  addNode, appendEvent, connect, createWorkspace, deleteWorkspace, duplicateWorkspace, getWorkspace,
  listConnections, listEvents, listNodes, listWorkspaces, NotFoundError, renameWorkspace, reorderWorkspaces,
  setArchived, setCamera, storageUsage, updateNode, ValidationError, type Context,
} from "../src/index.ts";
import { makeStore, type TestStore } from "./helpers.ts";

const stores: TestStore[] = [];
const fresh = () => {
  const s = makeStore();
  stores.push(s);
  return s.ctx;
};
afterEach(() => {
  while (stores.length) stores.pop()!.cleanup();
});

const box = { x: 0, y: 0, w: 100, h: 50 };
const snapshot = (ctx: Context, id: string) =>
  JSON.stringify({
    ws: getWorkspace(ctx, id),
    nodes: listNodes(ctx, id),
    conns: listConnections(ctx, id),
    ev: listEvents(ctx, id),
  });

describe("FR-001 workspaces", () => {
  it("AC-001.1: 50 workspaces stay independent", () => {
    const ctx = fresh();
    const ids = Array.from({ length: 50 }, (_, i) => {
      const ws = createWorkspace(ctx, `Projeto ${i}`);
      addNode(ctx, ws.id, { kind: "note", ...box, payload: { owner: i } });
      addNode(ctx, ws.id, { kind: "agent", ...box, payload: { owner: i } });
      appendEvent(ctx, { workspaceId: ws.id, kind: "test", actor: "t", payload: { owner: i } });
      return ws.id;
    });
    ids.forEach((id, i) => {
      const nodes = listNodes(ctx, id);
      expect(nodes).toHaveLength(2);
      expect(nodes.every((n) => n.workspaceId === id && (n.payload as { owner: number }).owner === i)).toBe(true);
      expect(listEvents(ctx, id).filter((e) => e.kind === "test")).toHaveLength(1);
    });
  });

  it("AC-001.1: an id from another workspace is refused, never silently used", () => {
    const ctx = fresh();
    const a = createWorkspace(ctx, "A");
    const b = createWorkspace(ctx, "B");
    const nodeA = addNode(ctx, a.id, { kind: "note", ...box });
    const nodeB = addNode(ctx, b.id, { kind: "note", ...box });
    expect(() => updateNode(ctx, b.id, nodeA.id, { x: 5 })).toThrow(NotFoundError);
    expect(() => connect(ctx, a.id, { from: nodeA.id, to: nodeB.id, kind: "comm" })).toThrow(NotFoundError);
    expect(listNodes(ctx, a.id)[0]!.x).toBe(0);
  });

  it("AC-001.1: the database itself rejects a cross-workspace connection (defense in depth)", () => {
    const ctx = fresh();
    const a = createWorkspace(ctx, "A");
    const b = createWorkspace(ctx, "B");
    const nodeA = addNode(ctx, a.id, { kind: "note", ...box });
    const nodeB = addNode(ctx, b.id, { kind: "note", ...box });
    expect(() =>
      ctx.db
        .prepare(
          "INSERT INTO connection (id, workspace_id, from_node, to_node, kind, created_at) VALUES ('x', ?, ?, ?, 'comm', 'now')",
        )
        .run(a.id, nodeA.id, nodeB.id),
    ).toThrow(/FOREIGN KEY/);
  });

  it("AC-001.2: deleting one workspace leaves every other one identical", () => {
    const ctx = fresh();
    const made = Array.from({ length: 5 }, (_, i) => {
      const ws = createWorkspace(ctx, `W${i}`);
      const n1 = addNode(ctx, ws.id, { kind: "agent", ...box });
      const n2 = addNode(ctx, ws.id, { kind: "note", ...box });
      connect(ctx, ws.id, { from: n1.id, to: n2.id, kind: "comm" });
      return ws.id;
    });
    const [victim, ...others] = made as [string, ...string[]];
    const before = others.map((id) => snapshot(ctx, id));
    deleteWorkspace(ctx, victim);
    expect(others.map((id) => snapshot(ctx, id))).toEqual(before);
    expect(() => getWorkspace(ctx, victim)).toThrow(NotFoundError);
    expect(ctx.db.prepare("SELECT count(*) c FROM node WHERE workspace_id = ?").get(victim)).toEqual({ c: 0 });
    expect(ctx.db.prepare("SELECT count(*) c FROM event WHERE workspace_id = ?").get(victim)).toEqual({ c: 0 });
  });

  it("AC-001.3: a duplicate is independent of the original", () => {
    const ctx = fresh();
    const src = createWorkspace(ctx, "Origem");
    const grp = addNode(ctx, src.id, { kind: "group", ...box });
    const n1 = addNode(ctx, src.id, { kind: "agent", ...box });
    const n2 = addNode(ctx, src.id, { kind: "note", ...box });
    updateNode(ctx, src.id, n1.id, { groupId: grp.id });
    connect(ctx, src.id, { from: n1.id, to: n2.id, kind: "comm", directed: false });
    setCamera(ctx, src.id, { x: 10, y: 20, zoom: 2 });

    const copy = duplicateWorkspace(ctx, src.id);
    expect(copy.name).toBe("Origem (cópia)");
    expect(copy.camera).toEqual({ x: 10, y: 20, zoom: 2 });
    const copyNodes = listNodes(ctx, copy.id);
    expect(copyNodes).toHaveLength(3);
    const originalIds = new Set(listNodes(ctx, src.id).map((n) => n.id));
    expect(copyNodes.every((n) => !originalIds.has(n.id))).toBe(true);
    const copyGroup = copyNodes.find((n) => n.kind === "group")!;
    expect(copyNodes.find((n) => n.kind === "agent")!.groupId).toBe(copyGroup.id);
    const [copyConn] = listConnections(ctx, copy.id);
    expect(copyConn!.directed).toBe(false);
    expect(copyNodes.map((n) => n.id)).toContain(copyConn!.from);

    const originalBefore = snapshot(ctx, src.id);
    updateNode(ctx, copy.id, copyNodes[1]!.id, { x: 999 });
    deleteWorkspace(ctx, copy.id);
    expect(snapshot(ctx, src.id)).toBe(originalBefore);
  });

  it("AC-001.4: archive hides, keeps data, and unarchive restores", () => {
    const ctx = fresh();
    const ws = createWorkspace(ctx, "Velho");
    addNode(ctx, ws.id, { kind: "note", ...box });
    setArchived(ctx, ws.id, true);
    expect(listWorkspaces(ctx).map((w) => w.id)).not.toContain(ws.id);
    expect(listWorkspaces(ctx, { includeArchived: true }).map((w) => w.id)).toContain(ws.id);
    expect(listNodes(ctx, ws.id)).toHaveLength(1);
    setArchived(ctx, ws.id, false);
    expect(listWorkspaces(ctx).map((w) => w.id)).toContain(ws.id);
  });

  it("AC-001.5: no artificial cap, 500 workspaces", () => {
    const ctx = fresh();
    for (let i = 0; i < 500; i++) createWorkspace(ctx, `W${i}`);
    expect(listWorkspaces(ctx)).toHaveLength(500);
  });

  it("rename, validation, order, search ignoring accents and case", () => {
    const ctx = fresh();
    const a = createWorkspace(ctx, "Café da Manhã");
    const b = createWorkspace(ctx, "Backend");
    expect(() => createWorkspace(ctx, "   ")).toThrow(ValidationError);
    expect(() => renameWorkspace(ctx, a.id, "")).toThrow(ValidationError);
    expect(renameWorkspace(ctx, b.id, "  API  ").name).toBe("API");
    expect(listWorkspaces(ctx, { query: "CAFE" }).map((w) => w.id)).toEqual([a.id]);
    reorderWorkspaces(ctx, [b.id, a.id]);
    expect(listWorkspaces(ctx).map((w) => w.id)).toEqual([b.id, a.id]);
    expect(() => reorderWorkspaces(ctx, ["missing"])).toThrow(NotFoundError);
  });

  it("camera persists per workspace and rejects out-of-range zoom", () => {
    const ctx = fresh();
    const a = createWorkspace(ctx, "A");
    const b = createWorkspace(ctx, "B");
    setCamera(ctx, a.id, { x: 1, y: 2, zoom: 0.5 });
    expect(getWorkspace(ctx, a.id).camera).toEqual({ x: 1, y: 2, zoom: 0.5 });
    expect(getWorkspace(ctx, b.id).camera).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(() => setCamera(ctx, a.id, { x: 0, y: 0, zoom: 3.1 })).toThrow(ValidationError);
    expect(() => setCamera(ctx, a.id, { x: 0, y: 0, zoom: 0.05 })).toThrow(ValidationError);
    expect(() => setCamera(ctx, a.id, { x: NaN, y: 0, zoom: 1 })).toThrow(ValidationError);
  });

  it("locked nodes refuse edits until unlocked; invalid geometry is rejected", () => {
    const ctx = fresh();
    const ws = createWorkspace(ctx, "W");
    const n = addNode(ctx, ws.id, { kind: "note", ...box });
    updateNode(ctx, ws.id, n.id, { locked: true });
    expect(() => updateNode(ctx, ws.id, n.id, { x: 1 })).toThrow(ValidationError);
    expect(updateNode(ctx, ws.id, n.id, { locked: false }).locked).toBe(false);
    expect(() => addNode(ctx, ws.id, { kind: "note", x: 0, y: 0, w: 0, h: 10 })).toThrow(ValidationError);
    expect(() => addNode(ctx, ws.id, { kind: "note", x: Infinity, y: 0, w: 5, h: 5 })).toThrow(ValidationError);
    expect(() => addNode(ctx, "nope", { kind: "note", ...box })).toThrow(NotFoundError);
  });

  it("storage usage counts only that workspace", () => {
    const ctx = fresh();
    const a = createWorkspace(ctx, "A");
    const b = createWorkspace(ctx, "B");
    addNode(ctx, a.id, { kind: "note", ...box, payload: { text: "x".repeat(1000) } });
    expect(storageUsage(ctx, a.id).nodes).toBe(1);
    expect(storageUsage(ctx, a.id).approxBytes).toBeGreaterThan(1000);
    expect(storageUsage(ctx, b.id).nodes).toBe(0);
  });

  it("the event log is scoped, ordered, and records the global deletion", () => {
    const ctx = fresh();
    const ws = createWorkspace(ctx, "W");
    renameWorkspace(ctx, ws.id, "W2");
    expect(listEvents(ctx, ws.id).map((e) => e.kind)).toEqual(["workspace.created", "workspace.renamed"]);
    deleteWorkspace(ctx, ws.id);
    const global = ctx.db.prepare("SELECT kind FROM event WHERE workspace_id IS NULL").all() as { kind: string }[];
    expect(global.map((e) => e.kind)).toEqual(["workspace.deleted"]);
  });
});
