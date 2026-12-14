import { afterEach, describe, expect, it } from "vitest";
import {
  DpapiEncryptor, NotFoundError, ValidationError, createBackup, deleteSecret, getSecret, hasSecret, listSecretNames,
  setSecret, addNode, createWorkspace,
} from "../src/index.ts";
import { TestEncryptor, filesContaining, makeStore, type TestStore } from "./helpers.ts";

const SENTINEL = "SENTINEL-sk-ant-api03-Zq8vN2mXk4Lp7RtYb1HcWd9JfGs5UaEo";

const stores: TestStore[] = [];
const fresh = () => {
  const s = makeStore();
  stores.push(s);
  return s;
};
afterEach(() => {
  while (stores.length) stores.pop()!.cleanup();
});

describe("FR-008 secrets", () => {
  it("round-trips, overwrites, lists names only, and deletes", () => {
    const { ctx } = fresh();
    const enc = new TestEncryptor();
    setSecret(ctx, enc, "anthropic", SENTINEL);
    expect(getSecret(ctx, enc, "anthropic")).toBe(SENTINEL);
    setSecret(ctx, enc, "anthropic", "second-value");
    expect(getSecret(ctx, enc, "anthropic")).toBe("second-value");
    setSecret(ctx, enc, "openai", "x");
    expect(listSecretNames(ctx)).toEqual(["anthropic", "openai"]);
    expect(hasSecret(ctx, "openai")).toBe(true);
    deleteSecret(ctx, "openai");
    expect(hasSecret(ctx, "openai")).toBe(false);
    expect(() => getSecret(ctx, enc, "openai")).toThrow(NotFoundError);
    expect(() => deleteSecret(ctx, "openai")).toThrow(NotFoundError);
  });

  it("rejects bad names and empty values", () => {
    const { ctx } = fresh();
    const enc = new TestEncryptor();
    for (const bad of ["", " ", "../etc", "a b", "x".repeat(65), "-lead"]) {
      expect(() => setSecret(ctx, enc, bad, "v")).toThrow(ValidationError);
    }
    expect(() => setSecret(ctx, enc, "ok", "")).toThrow(ValidationError);
  });

  it("a tampered blob is refused, not decrypted to garbage", () => {
    const { ctx } = fresh();
    const enc = new TestEncryptor();
    setSecret(ctx, enc, "k", SENTINEL);
    const row = ctx.db.prepare("SELECT blob FROM secret WHERE name = 'k'").get() as { blob: Uint8Array };
    const bad = Buffer.from(row.blob);
    bad[bad.length - 1] = bad[bad.length - 1]! ^ 0xff;
    ctx.db.prepare("UPDATE secret SET blob = ? WHERE name = 'k'").run(bad);
    expect(() => getSecret(ctx, enc, "k")).toThrow();
  });

  it("the event log records the name, never the value", () => {
    const { ctx } = fresh();
    const enc = new TestEncryptor();
    setSecret(ctx, enc, "anthropic", SENTINEL);
    deleteSecret(ctx, "anthropic");
    const rows = ctx.db.prepare("SELECT kind, payload_json FROM event WHERE kind LIKE 'secret.%' ORDER BY id").all() as Array<{ kind: string; payload_json: string }>;
    expect(rows.map((r) => r.kind)).toEqual(["secret.set", "secret.deleted"]);
    expect(rows.every((r) => !r.payload_json.includes(SENTINEL) && r.payload_json.includes("anthropic"))).toBe(true);
  });

  it("AC-008.5: the sentinel key appears in NO file the app produces (db, wal, shm, backup)", () => {
    const { ctx, dir } = fresh();
    const enc = new TestEncryptor();
    const ws = createWorkspace(ctx, "projeto");
    addNode(ctx, ws.id, { kind: "note", x: 0, y: 0, w: 10, h: 10, payload: { text: "ordinary note" } });
    setSecret(ctx, enc, "anthropic", SENTINEL);
    setSecret(ctx, enc, "openai", SENTINEL.replace("ant", "oai"));
    createBackup(ctx.db, `${dir}/backups`);
    // The WAL is deliberately NOT checkpointed, so any plaintext in it would be found too.
    expect(filesContaining(dir, SENTINEL)).toEqual([]);
    expect(filesContaining(dir, SENTINEL.replace("ant", "oai"))).toEqual([]);
  });

  it("the scan itself works: it finds the sentinel when it is stored in the clear", () => {
    const { ctx, dir } = fresh();
    const ws = createWorkspace(ctx, "oops");
    addNode(ctx, ws.id, { kind: "note", x: 0, y: 0, w: 10, h: 10, payload: { leaked: SENTINEL } });
    expect(filesContaining(dir, SENTINEL).length).toBeGreaterThan(0);
  });

  it.runIf(process.platform === "win32")(
    "real Windows DPAPI: round-trips, ciphertext hides the plaintext, tampering is rejected",
    () => {
      const dpapi = new DpapiEncryptor();
      const blob = dpapi.encrypt(Buffer.from(SENTINEL, "utf8"));
      expect(blob.length).toBeGreaterThan(SENTINEL.length);
      expect(blob.includes(Buffer.from(SENTINEL))).toBe(false);
      expect(dpapi.decrypt(blob).toString("utf8")).toBe(SENTINEL);
      const bad = Buffer.from(blob);
      bad[bad.length - 5] = bad[bad.length - 5]! ^ 0xff;
      expect(() => dpapi.decrypt(bad)).toThrow(/DPAPI/);

      const { ctx, dir } = fresh();
      setSecret(ctx, dpapi, "anthropic", SENTINEL);
      expect(getSecret(ctx, dpapi, "anthropic")).toBe(SENTINEL);
      expect(filesContaining(dir, SENTINEL)).toEqual([]);
    },
    90_000,
  );
});
