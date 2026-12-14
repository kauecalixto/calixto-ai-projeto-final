import { afterEach, describe, expect, it } from "vitest";
import {
  createContext, createWorkspace, getWorkspace, MIGRATIONS, openDatabase, schemaVersion, SchemaTooNewError,
  type Db, type Migration,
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

const LATEST = MIGRATIONS.at(-1)!.version;
const next: Migration = { version: LATEST + 1, name: "add workspace.color", up: ["ALTER TABLE workspace ADD COLUMN color TEXT"] };
const broken: Migration = {
  version: LATEST + 1,
  name: "half applied",
  up: ["ALTER TABLE workspace ADD COLUMN color TEXT", "THIS IS NOT SQL"],
};
const workspaceColumns = (db: Db) =>
  (db.prepare("PRAGMA table_info(workspace)").all() as { name: string }[]).map((c) => c.name);

describe("AC-008.2 migrations", () => {
  it("a new database reaches the latest version", () => {
    const s = fresh();
    expect(schemaVersion(s.ctx.db)).toBe(MIGRATIONS.at(-1)!.version);
  });

  it("migrating to the next version preserves existing data", () => {
    const s = fresh();
    const ws = createWorkspace(s.ctx, "Antes");
    s.ctx.db.close();
    const db = openDatabase(s.path, [...MIGRATIONS, next]);
    expect(schemaVersion(db)).toBe(LATEST + 1);
    expect(getWorkspace(createContext(db), ws.id).name).toBe("Antes");
    expect(workspaceColumns(db)).toContain("color");
    db.close();
  });

  it("a failing migration rolls back completely, including DDL that already ran", () => {
    const s = fresh();
    createWorkspace(s.ctx, "Intacto");
    s.ctx.db.close();
    expect(() => openDatabase(s.path, [...MIGRATIONS, broken])).toThrow();
    const db = openDatabase(s.path);
    expect(schemaVersion(db)).toBe(LATEST);
    expect(workspaceColumns(db)).not.toContain("color");
    expect(db.prepare("SELECT count(*) c FROM workspace").get()).toEqual({ c: 1 });
    db.close();
  });

  it("refuses a database written by a newer app instead of corrupting it", () => {
    const s = fresh();
    s.ctx.db.close();
    openDatabase(s.path, [...MIGRATIONS, next]).close();
    expect(() => openDatabase(s.path)).toThrow(SchemaTooNewError);
  });
});
