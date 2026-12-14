import { afterEach, describe, expect, it } from "vitest";
import {
  NotFoundError, ValidationError, createWorkspace, deleteWorkspace, getAppState, resolveActiveWorkspaceId, setAppState,
  setArchived,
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

describe("app state (AC-001.6 groundwork)", () => {
  it("stores and clears the active workspace", () => {
    const ctx = fresh();
    const ws = createWorkspace(ctx, "A");
    expect(getAppState(ctx, "activeWorkspaceId")).toBeNull();
    setAppState(ctx, "activeWorkspaceId", ws.id);
    expect(getAppState(ctx, "activeWorkspaceId")).toBe(ws.id);
    setAppState(ctx, "activeWorkspaceId", null);
    expect(getAppState(ctx, "activeWorkspaceId")).toBeNull();
  });

  it("refuses unknown keys and ids of workspaces that do not exist", () => {
    const ctx = fresh();
    expect(() => setAppState(ctx, "anything", "x")).toThrow(ValidationError);
    expect(() => getAppState(ctx, "__proto__")).toThrow(ValidationError);
    expect(() => setAppState(ctx, "activeWorkspaceId", "ghost")).toThrow(NotFoundError);
  });

  it("startup resolution falls back instead of failing when the saved workspace is gone or archived", () => {
    const ctx = fresh();
    const a = createWorkspace(ctx, "A");
    const b = createWorkspace(ctx, "B");
    expect(resolveActiveWorkspaceId(ctx)).toBe(a.id); // nothing saved: first visible
    setAppState(ctx, "activeWorkspaceId", b.id);
    expect(resolveActiveWorkspaceId(ctx)).toBe(b.id);
    setArchived(ctx, b.id, true);
    expect(resolveActiveWorkspaceId(ctx)).toBe(a.id); // archived: skipped
    setArchived(ctx, b.id, false);
    setAppState(ctx, "activeWorkspaceId", b.id);
    deleteWorkspace(ctx, b.id);
    expect(resolveActiveWorkspaceId(ctx)).toBe(a.id); // deleted: skipped, no throw
    deleteWorkspace(ctx, a.id);
    expect(resolveActiveWorkspaceId(ctx)).toBeNull();
  });
});
