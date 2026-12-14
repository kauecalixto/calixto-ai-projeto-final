import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { openDatabase } from "../src/index.ts";

const fixture = fileURLToPath(new URL("./fixtures/crash-writer.ts", import.meta.url));
const ITERATIONS = Number(process.env["CRASH_ITERATIONS"] ?? 20);

/** Starts the writer, waits for N committed batches, then kills it with no chance to clean up. */
function runAndKill(dbPath: string, ticksBeforeKill: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", fixture, dbPath], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let ticks = 0;
    let killed = false;
    let stderr = "";
    child.stderr.on("data", (d) => {
      stderr += String(d);
    });
    child.stdout.on("data", (d) => {
      ticks += String(d).split("\n").filter((l) => l === "tick").length;
      if (!killed && ticks >= ticksBeforeKill) {
        killed = true;
        child.kill("SIGKILL");
      }
    });
    child.on("error", reject);
    child.on("exit", () => (killed ? resolve(ticks) : reject(new Error(`child exited before kill: ${stderr}`))));
  });
}

describe("AC-008.1 crash safety", () => {
  it(`survives ${ITERATIONS} SIGKILLs: integrity ok, no torn transaction, committed work kept`, async () => {
    const dir = mkdtempSync(join(tmpdir(), "calixto-crash-"));
    const path = join(dir, "crash.db");
    try {
      let previousBatches = 0;
      for (let i = 0; i < ITERATIONS; i++) {
        const ticks = await runAndKill(path, 1 + Math.floor(Math.random() * 25));
        const db = openDatabase(path);
        try {
          expect(db.prepare("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
          expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
          const nodes = (db.prepare("SELECT count(*) c FROM node").get() as { c: number }).c;
          const batches = (db.prepare("SELECT count(*) c FROM event WHERE kind = 'batch'").get() as { c: number }).c;
          // Atomicity across tables: each batch committed its 10 nodes and its event, or neither.
          expect(nodes).toBe(batches * 10);
          // Durability: the child prints `tick` only after COMMIT returned, so every tick it reported must be on disk.
          expect(batches).toBeGreaterThanOrEqual(previousBatches + ticks);
          previousBatches = batches;
        } finally {
          db.close();
        }
      }
      expect(previousBatches).toBeGreaterThan(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 180_000);
});
