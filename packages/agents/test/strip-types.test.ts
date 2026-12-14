import { spawnSync } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const repo = resolve(import.meta.dirname, "..", "..", "..");

function tsFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return name === "node_modules" ? [] : tsFiles(full);
    return name.endsWith(".ts") ? [full] : [];
  });
}

/**
 * The daemon is started with `node src/main.ts`, i.e. Node's type STRIPPING, which supports only "erasable" syntax.
 * Vitest compiles with esbuild, which accepts more (parameter properties, enums, namespaces), so a test run can be
 * green while the real process crashes on import. This loads every source file the way the daemon does.
 *
 * Skipped on purpose: main.ts files (they start servers and read stdin when imported).
 */
describe("the code the daemon runs loads under Node's own type stripping", () => {
  const sources = ["packages/core/src", "packages/protocol/src", "packages/language/src", "packages/agents/src", "apps/desktop/src"]
    .flatMap((dir) => tsFiles(join(repo, dir)))
    .filter((file) => !file.endsWith("main.ts"));

  it("finds the sources it is supposed to check", () => {
    expect(sources.length).toBeGreaterThan(20);
    expect(sources.some((f) => f.endsWith("manager.ts"))).toBe(true);
  });

  it("imports every one of them without a syntax error", () => {
    const urls = sources.map((f) => pathToFileURL(f).href);
    // apps/desktop/src files import "electron" at runtime; as plain Node that resolves to the executable path, which is fine.
    const script = `const urls = ${JSON.stringify(urls)};
      const failures = [];
      for (const url of urls) {
        try { await import(url); } catch (e) { failures.push(url.split("/").slice(-3).join("/") + ": " + (e && e.code === "ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX" ? e.message : e?.message ?? String(e))); }
      }
      process.stdout.write(JSON.stringify(failures));`;
    const run = spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", "--input-type=module", "-e", script], { encoding: "utf8", timeout: 60_000 });
    const syntaxFailures = (JSON.parse(run.stdout || "[]") as string[]).filter((f) => /TypeScript|strip/i.test(f));
    expect(syntaxFailures).toEqual([]);
  });
});
