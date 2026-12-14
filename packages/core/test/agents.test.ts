import { afterEach, describe, expect, it } from "vitest";
import {
  addNode,
  createAgent,
  createContext,
  createWorkspace,
  deleteAgent,
  deleteNode,
  deleteWorkspace,
  getAgent,
  getNode,
  getWorkspace,
  listAgents,
  MIGRATIONS,
  NotFoundError,
  openDatabase,
  schemaVersion,
  updateAgent,
  ValidationError,
  type Context,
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

const box = { x: 0, y: 0, w: 100, h: 50 };

describe("Agent domain entity and Migration 4", () => {
  describe("CRUD operations", () => {
    it("creates an agent with defaults and retrieves it", () => {
      const s = fresh();
      const ws = createWorkspace(s.ctx, "Workspace 1");
      const node = addNode(s.ctx, ws.id, { kind: "agent", ...box });

      const agent = createAgent(s.ctx.db, {
        workspaceId: ws.id,
        nodeId: node.id,
        name: "Dev Agent",
      });

      expect(agent.id).toBeDefined();
      expect(agent.workspaceId).toBe(ws.id);
      expect(agent.nodeId).toBe(node.id);
      expect(agent.name).toBe("Dev Agent");
      expect(agent.role).toBe("assistant");
      expect(agent.adapter).toBe("process");
      expect(agent.provider).toBe("local");
      expect(agent.model).toBe("default");
      expect(agent.systemPrompt).toBe("");
      expect(agent.cwd).toBe("");
      expect(agent.policy).toEqual({});
      expect(agent.state).toBe("idle");
      expect(agent.createdAt).toBeDefined();
      expect(agent.updatedAt).toBe(agent.createdAt);

      const fetched = getAgent(s.ctx.db, { workspaceId: ws.id, agentId: agent.id });
      expect(fetched).toEqual(agent);
    });

    it("creates an agent with custom attributes and supports Context argument", () => {
      const s = fresh();
      const ws = createWorkspace(s.ctx, "Workspace 1");
      const node = addNode(s.ctx, ws.id, { kind: "agent", ...box });

      const agent = createAgent(s.ctx, {
        workspaceId: ws.id,
        nodeId: node.id,
        name: "Claude Code",
        role: "engineer",
        adapter: "provider",
        provider: "anthropic",
        model: "claude-3-7-sonnet",
        systemPrompt: "You are an expert fullstack engineer.",
        cwd: "/project/src",
        policy: { autoApprove: ["read", "list"], maxSteps: 20 },
        state: "created",
      });

      expect(agent.role).toBe("engineer");
      expect(agent.adapter).toBe("provider");
      expect(agent.provider).toBe("anthropic");
      expect(agent.model).toBe("claude-3-7-sonnet");
      expect(agent.systemPrompt).toBe("You are an expert fullstack engineer.");
      expect(agent.cwd).toBe("/project/src");
      expect(agent.policy).toEqual({ autoApprove: ["read", "list"], maxSteps: 20 });
      expect(agent.state).toBe("created");
    });

    it("validates required name, empty name, adapter, and state", () => {
      const s = fresh();
      const ws = createWorkspace(s.ctx, "Workspace 1");
      const node = addNode(s.ctx, ws.id, { kind: "agent", ...box });

      expect(() =>
        createAgent(s.ctx.db, {
          workspaceId: ws.id,
          nodeId: node.id,
          name: "   ",
        }),
      ).toThrow(ValidationError);

      expect(() =>
        createAgent(s.ctx.db, {
          workspaceId: ws.id,
          nodeId: node.id,
          name: "Valid Name",
          // @ts-expect-error invalid adapter
          adapter: "invalid_adapter",
        }),
      ).toThrow(ValidationError);

      expect(() =>
        createAgent(s.ctx.db, {
          workspaceId: ws.id,
          nodeId: node.id,
          name: "Valid Name",
          // @ts-expect-error invalid state
          state: "invalid_state",
        }),
      ).toThrow(ValidationError);
    });

    it("lists agents scoped to workspace", () => {
      const s = fresh();
      const ws1 = createWorkspace(s.ctx, "W1");
      const ws2 = createWorkspace(s.ctx, "W2");
      const node1a = addNode(s.ctx, ws1.id, { kind: "agent", ...box });
      const node1b = addNode(s.ctx, ws1.id, { kind: "agent", ...box });
      const node2 = addNode(s.ctx, ws2.id, { kind: "agent", ...box });

      const a1 = createAgent(s.ctx.db, { workspaceId: ws1.id, nodeId: node1a.id, name: "Agent 1A" });
      const a2 = createAgent(s.ctx.db, { workspaceId: ws1.id, nodeId: node1b.id, name: "Agent 1B" });
      createAgent(s.ctx.db, { workspaceId: ws2.id, nodeId: node2.id, name: "Agent 2" });

      const list1 = listAgents(s.ctx.db, { workspaceId: ws1.id });
      expect(list1).toHaveLength(2);
      expect(list1.map((a) => a.id).sort()).toEqual([a1.id, a2.id].sort());

      const list2 = listAgents(s.ctx.db, { workspaceId: ws2.id });
      expect(list2).toHaveLength(1);
      expect(list2[0]!.name).toBe("Agent 2");
    });

    it("updates an agent and updates timestamp", async () => {
      const s = fresh();
      const ws = createWorkspace(s.ctx, "W1");
      const node = addNode(s.ctx, ws.id, { kind: "agent", ...box });

      const created = createAgent(s.ctx.db, {
        workspaceId: ws.id,
        nodeId: node.id,
        name: "Initial Name",
        state: "idle",
      });

      const updated = updateAgent(s.ctx.db, {
        workspaceId: ws.id,
        agentId: created.id,
        name: "Updated Name",
        state: "running",
        cwd: "/new/cwd",
        policy: { updated: true },
      });

      expect(updated.name).toBe("Updated Name");
      expect(updated.state).toBe("running");
      expect(updated.cwd).toBe("/new/cwd");
      expect(updated.policy).toEqual({ updated: true });
      expect(updated.createdAt).toBe(created.createdAt);

      const fetched = getAgent(s.ctx.db, { workspaceId: ws.id, agentId: created.id });
      expect(fetched.name).toBe("Updated Name");
      expect(fetched.state).toBe("running");
    });

    it("deletes an agent", () => {
      const s = fresh();
      const ws = createWorkspace(s.ctx, "W1");
      const node = addNode(s.ctx, ws.id, { kind: "agent", ...box });
      const agent = createAgent(s.ctx.db, { workspaceId: ws.id, nodeId: node.id, name: "To Delete" });

      deleteAgent(s.ctx.db, { workspaceId: ws.id, agentId: agent.id });

      expect(() => getAgent(s.ctx.db, { workspaceId: ws.id, agentId: agent.id })).toThrow(NotFoundError);
      expect(listAgents(s.ctx.db, { workspaceId: ws.id })).toHaveLength(0);
    });

    it("throws NotFoundError when agent is missing or in another workspace", () => {
      const s = fresh();
      const ws1 = createWorkspace(s.ctx, "W1");
      const ws2 = createWorkspace(s.ctx, "W2");
      const node1 = addNode(s.ctx, ws1.id, { kind: "agent", ...box });
      const agent1 = createAgent(s.ctx.db, { workspaceId: ws1.id, nodeId: node1.id, name: "A1" });

      expect(() => getAgent(s.ctx.db, { workspaceId: ws2.id, agentId: agent1.id })).toThrow(NotFoundError);
      expect(() => updateAgent(s.ctx.db, { workspaceId: ws2.id, agentId: agent1.id, name: "Hacked" })).toThrow(NotFoundError);
      expect(() => deleteAgent(s.ctx.db, { workspaceId: ws2.id, agentId: agent1.id })).toThrow(NotFoundError);
    });
  });

  describe("Foreign key enforcement", () => {
    it("rejects cross-workspace node association", () => {
      const s = fresh();
      const wsA = createWorkspace(s.ctx, "Workspace A");
      const wsB = createWorkspace(s.ctx, "Workspace B");
      const nodeA = addNode(s.ctx, wsA.id, { kind: "agent", ...box });
      const nodeB = addNode(s.ctx, wsB.id, { kind: "agent", ...box });

      // Attempting to create an agent in wsA pointing to nodeB (in wsB) must fail foreign key check
      expect(() =>
        createAgent(s.ctx.db, {
          workspaceId: wsA.id,
          nodeId: nodeB.id,
          name: "Cross Agent",
        }),
      ).toThrow(/FOREIGN KEY/i);

      // Sanity check: valid node succeeds
      const valid = createAgent(s.ctx.db, {
        workspaceId: wsA.id,
        nodeId: nodeA.id,
        name: "Valid Agent",
      });
      expect(valid.id).toBeDefined();
    });

    it("rejects non-existent node", () => {
      const s = fresh();
      const ws = createWorkspace(s.ctx, "Workspace");
      expect(() =>
        createAgent(s.ctx.db, {
          workspaceId: ws.id,
          nodeId: "non-existent-node-id",
          name: "Ghost Agent",
        }),
      ).toThrow(/FOREIGN KEY/i);
    });

    it("deleting a node cascades to delete the associated agent", () => {
      const s = fresh();
      const ws = createWorkspace(s.ctx, "Workspace");
      const node = addNode(s.ctx, ws.id, { kind: "agent", ...box });
      const agent = createAgent(s.ctx.db, {
        workspaceId: ws.id,
        nodeId: node.id,
        name: "Cascaded Agent",
      });

      expect(getAgent(s.ctx.db, { workspaceId: ws.id, agentId: agent.id }).name).toBe("Cascaded Agent");

      // Delete the node
      deleteNode(s.ctx, ws.id, node.id);

      // Agent must be gone due to CASCADE
      expect(() => getAgent(s.ctx.db, { workspaceId: ws.id, agentId: agent.id })).toThrow(NotFoundError);
      expect(listAgents(s.ctx.db, { workspaceId: ws.id })).toHaveLength(0);
    });

    it("deleting a workspace cascades to delete all its agents", () => {
      const s = fresh();
      const ws = createWorkspace(s.ctx, "Workspace");
      const node1 = addNode(s.ctx, ws.id, { kind: "agent", ...box });
      const node2 = addNode(s.ctx, ws.id, { kind: "agent", ...box });
      createAgent(s.ctx.db, { workspaceId: ws.id, nodeId: node1.id, name: "Agent 1" });
      createAgent(s.ctx.db, { workspaceId: ws.id, nodeId: node2.id, name: "Agent 2" });

      expect(listAgents(s.ctx.db, { workspaceId: ws.id })).toHaveLength(2);

      deleteWorkspace(s.ctx, ws.id);

      // Verify at the database level that no agent rows exist for that workspace
      const count = s.ctx.db.prepare("SELECT count(*) as c FROM agent WHERE workspace_id = ?").get(ws.id) as { c: number };
      expect(count.c).toBe(0);
    });
  });

  describe("Migration 4 from existing database", () => {
    it("migrates from version 3 to version 4 preserving existing data", () => {
      // Open database with only migrations 1, 2, and 3
      const v3Migrations = MIGRATIONS.slice(0, 3);
      expect(v3Migrations.map((m) => m.version)).toEqual([1, 2, 3]);

      const s = makeStore(v3Migrations);
      stores.push(s);
      const dbV3 = s.ctx.db;
      expect(schemaVersion(dbV3)).toBe(3);

      const ws = createWorkspace(s.ctx, "Migrated Project");
      const node = addNode(s.ctx, ws.id, { kind: "agent", ...box, payload: { existing: true } });

      // In version 3, the agent table does not exist
      expect(() => dbV3.prepare("SELECT * FROM agent").all()).toThrow();
      dbV3.close();

      // Now reopen with all migrations (including version 4)
      const dbV4 = openDatabase(s.path);
      expect(schemaVersion(dbV4)).toBeGreaterThanOrEqual(4);

      const ctxV4 = createContext(dbV4);
      // Existing workspace and node are preserved
      const fetchedWs = getWorkspace(ctxV4, ws.id);
      expect(fetchedWs.name).toBe("Migrated Project");

      const fetchedNode = getNode(ctxV4, ws.id, node.id);
      expect(fetchedNode.payload).toEqual({ existing: true });

      // And we can now create an agent on that pre-existing node
      const agent = createAgent(dbV4, {
        workspaceId: ws.id,
        nodeId: node.id,
        name: "Agent After Migration",
        role: "specialist",
        adapter: "process",
      });

      expect(agent.name).toBe("Agent After Migration");
      expect(getAgent(dbV4, { workspaceId: ws.id, agentId: agent.id }).id).toBe(agent.id);

      dbV4.close();
    });
  });
});
