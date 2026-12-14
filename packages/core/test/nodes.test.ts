import { describe, expect, it } from "vitest";
import { createContext, NotFoundError, ValidationError } from "../src/context.ts";
import { createWorkspace } from "../src/workspaces.ts";
import { addNode, connect, deleteNode, disconnect, getConnection, getNode, listConnections, listNodes, moveNodes, updateNode } from "../src/nodes.ts";
import { makeStore } from "./helpers.ts";

describe("Canvas Nodes & Connections Engine", () => {
  it("CRUD lifecycle of nodes with bounds validation and locking", () => {
    const s = makeStore();
    try {
      const ws = createWorkspace(s.ctx, "Canvas Project");

      // 1. Create nodes
      const nodeA = addNode(s.ctx, ws.id, {
        kind: "agent",
        x: 100,
        y: 150,
        w: 300,
        h: 200,
        z: 1,
        payload: { name: "Agent Alpha", role: "engineer" },
      });
      expect(nodeA.id).toBeTruthy();
      expect(nodeA.workspaceId).toBe(ws.id);
      expect(nodeA.kind).toBe("agent");
      expect(nodeA.x).toBe(100);
      expect(nodeA.y).toBe(150);
      expect(nodeA.w).toBe(300);
      expect(nodeA.h).toBe(200);

      // 2. Reject non-finite or non-positive dimensions
      expect(() => addNode(s.ctx, ws.id, { kind: "note", x: NaN, y: 0, w: 100, h: 100 })).toThrow(ValidationError);
      expect(() => addNode(s.ctx, ws.id, { kind: "note", x: 0, y: 0, w: 0, h: 100 })).toThrow(ValidationError);
      expect(() => addNode(s.ctx, ws.id, { kind: "note", x: 0, y: 0, w: 100, h: -5 })).toThrow(ValidationError);

      // 3. Update node position and dimensions
      const updated = updateNode(s.ctx, ws.id, nodeA.id, { x: 250, y: 350, w: 400, z: 5 });
      expect(updated.x).toBe(250);
      expect(updated.y).toBe(350);
      expect(updated.w).toBe(400);
      expect(updated.z).toBe(5);

      // 4. Locking behavior
      updateNode(s.ctx, ws.id, nodeA.id, { locked: true });
      expect(() => updateNode(s.ctx, ws.id, nodeA.id, { x: 500 })).toThrow(ValidationError);
      // Unlock succeeds
      updateNode(s.ctx, ws.id, nodeA.id, { locked: false });
      const moved = updateNode(s.ctx, ws.id, nodeA.id, { x: 500 });
      expect(moved.x).toBe(500);

      // 5. Delete node
      deleteNode(s.ctx, ws.id, nodeA.id);
      expect(() => getNode(s.ctx, ws.id, nodeA.id)).toThrow(NotFoundError);
    } finally {
      s.cleanup();
    }
  });

  it("Cross-workspace isolation: nodes and connections cannot cross workspaces", () => {
    const s = makeStore();
    try {
      const ws1 = createWorkspace(s.ctx, "WS 1");
      const ws2 = createWorkspace(s.ctx, "WS 2");

      const n1 = addNode(s.ctx, ws1.id, { kind: "agent", x: 0, y: 0, w: 100, h: 100 });
      const n2 = addNode(s.ctx, ws2.id, { kind: "agent", x: 0, y: 0, w: 100, h: 100 });

      // Listing in ws1 only returns n1
      const list1 = listNodes(s.ctx, ws1.id);
      expect(list1).toHaveLength(1);
      expect(list1[0]!.id).toBe(n1.id);

      // Cross-workspace query throws NotFoundError
      expect(() => getNode(s.ctx, ws1.id, n2.id)).toThrow(NotFoundError);

      // Cannot connect nodes across different workspaces
      expect(() => connect(s.ctx, ws1.id, { from: n1.id, to: n2.id, kind: "comm" })).toThrow(NotFoundError);
    } finally {
      s.cleanup();
    }
  });

  it("Connection rules: prevention of duplicates and self-connections", () => {
    const s = makeStore();
    try {
      const ws = createWorkspace(s.ctx, "Graph WS");

      const agent1 = addNode(s.ctx, ws.id, { kind: "agent", x: 0, y: 0, w: 100, h: 100 });
      const agent2 = addNode(s.ctx, ws.id, { kind: "agent", x: 200, y: 0, w: 100, h: 100 });
      const note1 = addNode(s.ctx, ws.id, { kind: "note", x: 400, y: 0, w: 100, h: 100 });

      // Self connection rejected
      expect(() => connect(s.ctx, ws.id, { from: agent1.id, to: agent1.id, kind: "comm" })).toThrow(ValidationError);

      // 'ref' from note to agent allowed
      const refConn = connect(s.ctx, ws.id, { from: note1.id, to: agent1.id, kind: "ref" });
      expect(refConn.kind).toBe("ref");

      // 'comm' between two agents allowed
      const commConn = connect(s.ctx, ws.id, { from: agent1.id, to: agent2.id, kind: "comm" });
      expect(commConn.kind).toBe("comm");

      // Duplicate connection rejected
      expect(() => connect(s.ctx, ws.id, { from: agent1.id, to: agent2.id, kind: "comm" })).toThrow(ValidationError);

      // Disconnect
      disconnect(s.ctx, ws.id, commConn.id);
      expect(() => getConnection(s.ctx, ws.id, commConn.id)).toThrow(NotFoundError);
    } finally {
      s.cleanup();
    }
  });

  it("Cycle detection: prevents circular dependencies on 'dep' connections", () => {
    const s = makeStore();
    try {
      const ws = createWorkspace(s.ctx, "DAG WS");

      const nA = addNode(s.ctx, ws.id, { kind: "agent", x: 0, y: 0, w: 100, h: 100 });
      const nB = addNode(s.ctx, ws.id, { kind: "agent", x: 200, y: 0, w: 100, h: 100 });
      const nC = addNode(s.ctx, ws.id, { kind: "agent", x: 400, y: 0, w: 100, h: 100 });

      // Form chain: A -> B -> C
      connect(s.ctx, ws.id, { from: nA.id, to: nB.id, kind: "dep", directed: true });
      connect(s.ctx, ws.id, { from: nB.id, to: nC.id, kind: "dep", directed: true });

      // Trying to connect C -> A must be blocked because it forms a cycle (A -> B -> C -> A)
      expect(() => connect(s.ctx, ws.id, { from: nC.id, to: nA.id, kind: "dep", directed: true })).toThrow(
        /circular dependency detected/,
      );

      // Trying to connect B -> A must also be blocked
      expect(() => connect(s.ctx, ws.id, { from: nB.id, to: nA.id, kind: "dep", directed: true })).toThrow(
        /circular dependency detected/,
      );

      // But non-'dep' connections (e.g. 'comm' or 'ref') are allowed in reverse
      const comm = connect(s.ctx, ws.id, { from: nC.id, to: nA.id, kind: "comm" });
      expect(comm.id).toBeTruthy();
    } finally {
      s.cleanup();
    }
  });

  it("Cascade deletion: deleting a node cleans up all connected edges automatically", () => {
    const s = makeStore();
    try {
      const ws = createWorkspace(s.ctx, "Cascade WS");

      const n1 = addNode(s.ctx, ws.id, { kind: "agent", x: 0, y: 0, w: 100, h: 100 });
      const n2 = addNode(s.ctx, ws.id, { kind: "agent", x: 200, y: 0, w: 100, h: 100 });
      const n3 = addNode(s.ctx, ws.id, { kind: "note", x: 400, y: 0, w: 100, h: 100 });

      connect(s.ctx, ws.id, { from: n1.id, to: n2.id, kind: "comm" });
      connect(s.ctx, ws.id, { from: n3.id, to: n1.id, kind: "ref" });

      expect(listConnections(s.ctx, ws.id)).toHaveLength(2);

      // Delete n1: both connections must be deleted by cascade in SQLite
      deleteNode(s.ctx, ws.id, n1.id);

      const remainingConns = listConnections(s.ctx, ws.id);
      expect(remainingConns).toHaveLength(0);
    } finally {
      s.cleanup();
    }
  });

  it("Atomic batch moves via moveNodes", () => {
    const s = makeStore();
    try {
      const ws = createWorkspace(s.ctx, "Move WS");

      const n1 = addNode(s.ctx, ws.id, { kind: "agent", x: 10, y: 20, w: 100, h: 100 });
      const n2 = addNode(s.ctx, ws.id, { kind: "note", x: 30, y: 40, w: 100, h: 100 });

      moveNodes(s.ctx, ws.id, [
        { id: n1.id, x: 110, y: 120 },
        { id: n2.id, x: 130, y: 140 },
      ]);

      expect(getNode(s.ctx, ws.id, n1.id).x).toBe(110);
      expect(getNode(s.ctx, ws.id, n1.id).y).toBe(120);
      expect(getNode(s.ctx, ws.id, n2.id).x).toBe(130);
      expect(getNode(s.ctx, ws.id, n2.id).y).toBe(140);
    } finally {
      s.cleanup();
    }
  });
});
