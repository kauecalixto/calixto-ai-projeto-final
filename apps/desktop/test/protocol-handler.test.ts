import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CONTENT_SECURITY_POLICY, createAppProtocolHandler, isTrustedUrl } from "../src/security.ts";
import { removeDir } from "./helpers.ts";

/**
 * Unit tests for the file-serving handler, run in plain Node with real Request objects.
 * Why not only through Electron: Chromium normalises some traversal spellings (`..`, `%2e%2e/`) before the handler
 * ever sees them, so an end-to-end test cannot tell whether the handler's OWN checks work. In Node,
 * `%5c` and `%2f` reach the handler intact, which is exactly what these checks exist for.
 */
const SECRET = "OUTSIDE-THE-RENDERER-ROOT";
let outer: string;
let handler: (request: Request) => Promise<Response>;

beforeAll(() => {
  outer = mkdtempSync(join(tmpdir(), "calixto-handler-"));
  const root = join(outer, "renderer");
  mkdirSync(join(root, "nested"), { recursive: true });
  writeFileSync(join(root, "index.html"), "<p>index</p>");
  writeFileSync(join(root, "app.js"), "export const ok = 1;");
  writeFileSync(join(root, "style.css"), "body{}");
  writeFileSync(join(root, "nested", "ok.js"), "export const nested = 1;");
  writeFileSync(join(root, "notes.txt"), "extension that is not served");
  writeFileSync(join(outer, "secret.json"), JSON.stringify({ secret: SECRET }));
  // A sibling whose NAME starts with the root's name: the classic startsWith(root) prefix mistake serves this.
  mkdirSync(join(outer, "renderer-evil"));
  writeFileSync(join(outer, "renderer-evil", "secret.json"), JSON.stringify({ secret: SECRET }));
  handler = createAppProtocolHandler(root);
});

afterAll(() => removeDir(outer));

const get = (url: string) => handler(new Request(url));

describe("what the handler serves", () => {
  it("serves the renderer files with the right type and the full set of security headers", async () => {
    const cases: Array<[string, string]> = [
      ["opencanvas://app/index.html", "text/html"],
      ["opencanvas://app/", "text/html"],
      ["opencanvas://app/app.js", "text/javascript"],
      ["opencanvas://app/style.css", "text/css"],
      ["opencanvas://app/nested/ok.js", "text/javascript"],
    ];
    for (const [url, type] of cases) {
      const res = await get(url);
      expect(res.status, url).toBe(200);
      expect(res.headers.get("content-type"), url).toContain(type);
      expect(res.headers.get("content-security-policy"), url).toBe(CONTENT_SECURITY_POLICY);
      expect(res.headers.get("x-content-type-options"), url).toBe("nosniff");
      expect(res.headers.get("cache-control"), url).toBe("no-store");
    }
  });

  it("the policy forbids the dangerous things outright", () => {
    for (const directive of ["default-src 'none'", "script-src 'self'", "connect-src 'none'", "object-src 'none'", "frame-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'"]) {
      expect(CONTENT_SECURITY_POLICY).toContain(directive);
    }
    expect(CONTENT_SECURITY_POLICY).not.toMatch(/unsafe-inline|unsafe-eval|\*/);
  });
});

describe("what the handler refuses", () => {
  const refused: Array<[string, string]> = [
    ["opencanvas://app/..%5csecret.json", "encoded backslash"],
    ["opencanvas://app/%2e%2e%5csecret.json", "encoded dot-dot with backslash"],
    ["opencanvas://app/nested/..%5c..%5csecret.json", "backslash climbing from a subfolder"],
    ["opencanvas://app/..%2fsecret.json", "encoded forward slash"],
    ["opencanvas://app/nested/..%2f..%2fsecret.json", "encoded slash climbing from a subfolder"],
    ["opencanvas://app/..%2frenderer-evil%2fsecret.json", "sibling directory sharing the root's name as a prefix"],
    ["opencanvas://app/%2e%2e/secret.json", "dot-dot written with %2e"],
    ["opencanvas://app/../secret.json", "literal dot-dot"],
    ["opencanvas://app/index.html%00.png", "NUL byte"],
    ["opencanvas://app/C:/Windows/win.ini", "drive-letter path"],
    ["opencanvas://app/notes.txt", "file type we do not serve"],
    ["opencanvas://app/nested", "a directory"],
    ["opencanvas://app/missing.js", "a file that does not exist"],
    ["opencanvas://other/index.html", "another host"],
    ["opencanvas://app/%E0%A4%A", "malformed percent-encoding"],
  ];

  it.each(refused)("%s (%s) is a 404 and never leaks the file outside the root", async (url) => {
    const res = await get(url);
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain(SECRET);
  });
});

describe("isTrustedUrl", () => {
  it("accepts only pages served by this handler", () => {
    expect(isTrustedUrl("opencanvas://app/index.html")).toBe(true);
    for (const url of ["opencanvas://evil/index.html", "https://app/index.html", "http://127.0.0.1/", "file:///C:/x.html", "data:text/html,<p>x</p>", "about:blank", "not a url", ""]) {
      expect(isTrustedUrl(url), url).toBe(false);
    }
  });
});
