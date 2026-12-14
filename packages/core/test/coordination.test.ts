import { afterEach, describe, expect, it } from "vitest";
import {
  createWorkspace, addNode, createAgent,
  createDelegationWorkflow, listTasks, getTask, updateTask,
  acquireFileLock, releaseFileLock, listFileLocks,
  createAccount, listAccounts, getAccount, setActiveAccount,
  readNote, writeNote, getNoteHistory,
  redactString, redactObject, maskSecretId, ForbiddenError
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

describe("Parte F, G, H, I — Coordination, Accounts, FileLocks, Notes, Redaction", () => {
  it("executes multi-agent workflow: Leader -> Dev -> QA -> Reviewer -> Leader consolidation", () => {
    const s = fresh();
    const ws = createWorkspace(s.ctx, "Coordinated Project");
    const node1 = addNode(s.ctx, ws.id, { kind: "agent", x: 0, y: 0, w: 100, h: 100 });
    const node2 = addNode(s.ctx, ws.id, { kind: "agent", x: 100, y: 0, w: 100, h: 100 });
    const node3 = addNode(s.ctx, ws.id, { kind: "agent", x: 200, y: 0, w: 100, h: 100 });
    const node4 = addNode(s.ctx, ws.id, { kind: "agent", x: 300, y: 0, w: 100, h: 100 });

    const leader = createAgent(s.ctx, { workspaceId: ws.id, nodeId: node1.id, name: "Leader", role: "leader" });
    const dev = createAgent(s.ctx, { workspaceId: ws.id, nodeId: node2.id, name: "Dev", role: "developer" });
    const qa = createAgent(s.ctx, { workspaceId: ws.id, nodeId: node3.id, name: "QA", role: "qa" });
    const rev = createAgent(s.ctx, { workspaceId: ws.id, nodeId: node4.id, name: "Reviewer", role: "reviewer" });

    const flow = createDelegationWorkflow(s.ctx, ws.id, {
      title: "Construir autenticação OAuth2",
      description: "Implementação completa de ponta a ponta",
      leaderAgentId: leader.id,
      developerAgentId: dev.id,
      qaAgentId: qa.id,
      reviewerAgentId: rev.id,
    });

    expect(flow.rootTask.title).toContain("Construir autenticação OAuth2");
    expect(flow.subtasks).toHaveLength(5);

    // Initial states: planTask is pending, others are blocked on their dependencies
    const [planTask, devTask, qaTask, reviewTask, consolTask] = flow.subtasks as any[];
    expect(planTask.status).toBe("pending");
    expect(devTask.status).toBe("blocked");
    expect(qaTask.status).toBe("blocked");

    // 1. Leader finishes planning
    updateTask(s.ctx, { workspaceId: ws.id, taskId: planTask.id, patch: { status: "completed" } });
    const devAfterPlan = getTask(s.ctx, { workspaceId: ws.id, taskId: devTask.id });
    expect(devAfterPlan.status).toBe("ready");

    // 2. Dev finishes implementation
    updateTask(s.ctx, { workspaceId: ws.id, taskId: devTask.id, patch: { status: "completed" } });
    const qaAfterDev = getTask(s.ctx, { workspaceId: ws.id, taskId: qaTask.id });
    expect(qaAfterDev.status).toBe("ready");

    // 3. QA tests pass
    updateTask(s.ctx, { workspaceId: ws.id, taskId: qaTask.id, patch: { status: "completed" } });
    const revAfterQA = getTask(s.ctx, { workspaceId: ws.id, taskId: reviewTask.id });
    expect(revAfterQA.status).toBe("ready");

    // 4. Reviewer approves
    updateTask(s.ctx, { workspaceId: ws.id, taskId: reviewTask.id, patch: { status: "completed" } });
    const consolAfterRev = getTask(s.ctx, { workspaceId: ws.id, taskId: consolTask.id });
    expect(consolAfterRev.status).toBe("ready");
  });

  it("coordinates file locks between concurrent agents", () => {
    const s = fresh();
    const ws = createWorkspace(s.ctx, "Lock Workspace");

    // Agent 1 acquires lock on auth.ts
    const lock1 = acquireFileLock(s.ctx, { workspaceId: ws.id, filePath: "src/auth.ts", agentId: "agent-1" });
    expect(lock1.ok).toBe(true);

    // Agent 2 attempts to acquire lock on the same file -> rejected
    const lock2 = acquireFileLock(s.ctx, { workspaceId: ws.id, filePath: "src/auth.ts", agentId: "agent-2" });
    expect(lock2.ok).toBe(false);
    expect(lock2.error).toContain("locked by agent 'agent-1'");

    // Agent 1 releases lock
    const released = releaseFileLock(s.ctx, ws.id, "src/auth.ts", "agent-1");
    expect(released).toBe(true);

    // Now Agent 2 can acquire it
    const lock2Retry = acquireFileLock(s.ctx, { workspaceId: ws.id, filePath: "src/auth.ts", agentId: "agent-2" });
    expect(lock2Retry.ok).toBe(true);
  });

  it("manages named accounts with active status and credential masking", () => {
    const s = fresh();
    const acc1 = createAccount(s.ctx, {
      name: "OpenAI Conta Pessoal",
      provider: "openai",
      apiKey: "sk-proj-1234567890abcdef123456",
      active: true,
    });

    expect(acc1.active).toBe(true);
    expect(acc1.nonSecretId).toBe("sk-p••••3456");

    // Adding second account for same provider set active
    const acc2 = createAccount(s.ctx, {
      name: "OpenAI Conta Trabalho",
      provider: "openai",
      apiKey: "sk-proj-9876543210fedcba654321",
      active: true,
    });

    expect(acc2.active).toBe(true);
    const refreshedAcc1 = getAccount(s.ctx, acc1.id);
    expect(refreshedAcc1.active).toBe(false);

    const list = listAccounts(s.ctx, "openai");
    expect(list).toHaveLength(2);
  });

  it("manages markdown notes with version history and agent permissions", () => {
    const s = fresh();
    const ws = createWorkspace(s.ctx, "Notes WS");

    // User creates a note
    const note = writeNote(s.ctx, ws.id, "Spec Geral", "# Especificação do Projeto\nVersão 1.0", "user");
    expect(note.title).toBe("Spec Geral");
    expect(note.version).toBe(1);

    // Update note creates version 2 in history
    const updated = writeNote(s.ctx, ws.id, note.id, "# Especificação do Projeto\nVersão 1.1 - Atualizado", "user");
    expect(updated.version).toBe(2);

    const history = getNoteHistory(s.ctx, ws.id, note.id);
    expect(history).toHaveLength(2);
    expect(history[0]!.version).toBe(2);
    expect(history[1]!.version).toBe(1);

    // An unconnected agent cannot read or write the note
    const agentNode = addNode(s.ctx, ws.id, { kind: "agent", x: 0, y: 0, w: 100, h: 100 });
    const rogueAgent = createAgent(s.ctx, { workspaceId: ws.id, nodeId: agentNode.id, name: "Rogue", role: "engineer" });

    expect(() => readNote(s.ctx, ws.id, note.id, rogueAgent.id)).toThrow(ForbiddenError);
  });

  it("redacts sensitive keys from strings and objects", () => {
    const raw = "Erro com a chave sk-123456789012345678 e Bearer token123abc456def";
    const redacted = redactString(raw);
    expect(redacted).not.toContain("sk-123456789012345678");
    expect(redacted).toContain("[REDACTED]");

    const obj = {
      username: "user1",
      apiKey: "sk-proj-999999999999999999",
      secret: "supersecret",
      nested: { token: "token123" },
    };
    const redactedObj = redactObject(obj);
    expect(redactedObj.apiKey).toBe("[REDACTED]");
    expect(redactedObj.secret).toBe("[REDACTED]");
    expect(redactedObj.nested.token).toBe("[REDACTED]");
    expect(redactedObj.username).toBe("user1");
  });
});
