"""Mutation check: remove one defence at a time and confirm the test suite notices.

Usage:
  python -I scripts/mutate.py                 # everything
  python -I scripts/mutate.py core            # only mutations whose id starts with "core"
  python -I scripts/mutate.py desktop

Each mutation edits source files, runs the named test file, records which tests failed, and ALWAYS restores
the original text (also on error). `expect="survive"` marks a defence that is deliberately redundant: removing
only that one layer must NOT be caught, because another layer still holds. A surprise (killed when expected to
survive, or survived when expected to be killed) makes the script exit with 1.
"""
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PKG = {"core": ROOT / "packages" / "core", "agents": ROOT / "packages" / "agents", "desktop": ROOT / "apps" / "desktop"}

# (id, package whose tests run, [(file relative to the repo root, original, mutated), ...], test file, expect)
M = [
    ("core.1 integrity check opens read-write (deletes WAL on close)", "core",
     [("packages/core/src/integrity.ts", "new DatabaseSync(path, { readOnly: true })", "new DatabaseSync(path)")], "test/recovery.test.ts", "kill"),
    ("core.2 backup skips VACUUM after stripping secrets", "core",
     [("packages/core/src/backup.ts", 'copy.exec("VACUUM"); // rewrite so no freed page still holds secret ciphertext', "")], "test/backup.test.ts", "kill"),
    ("core.3 backup keeps the secret table", "core",
     [("packages/core/src/backup.ts", 'copy.exec("DELETE FROM secret");', "")], "test/backup.test.ts", "kill"),
    ("core.4 integrity check ignores quick_check result", "core",
     [("packages/core/src/integrity.ts", 'if (rows.length === 1 && rows[0]!.quick_check === "ok") return { ok: true };', "return { ok: true };")], "test/recovery.test.ts", "kill"),
    ("core.5 verifyBackup skips the checksum", "core",
     [("packages/core/src/backup.ts", "if (sha256File(backupPath) !== manifest.sha256)", "if (false as boolean)")], "test/backup.test.ts", "kill"),
    ("core.6 secrets stored in the clear", "core",
     [("packages/core/src/secrets.ts", 'const blob = enc.encrypt(Buffer.from(value, "utf8"));', 'const blob = Buffer.from(value, "utf8");')], "test/secrets.test.ts", "kill"),
    ("core.7 restore deletes the existing database instead of quarantining it", "core",
     [("packages/core/src/backup.ts", 'moveAside(options.targetPath, options.quarantineDir, "replaced")', "(rmSync(options.targetPath, { force: true }), null)")], "test/backup.test.ts", "kill"),
    ("core.8 app state accepts a workspace id that does not exist", "core",
     [("packages/core/src/appstate.ts", 'if (key === "activeWorkspaceId") getWorkspace(ctx, value);', "")], "test/appstate.test.ts", "kill"),

    ("agents.1 client sends oversized requests (daemon then hangs up)", "agents",
     [("packages/protocol/src/client.ts", "if (Buffer.byteLength(line) > MAX_LINE_BYTES) {", "if (false as boolean) {")], "test/server.test.ts", "kill"),

    ("agents.2 erasable-syntax guard: non-strippable TypeScript (an enum) enters the daemon's code", "agents",
     [("packages/agents/src/pty/manager.ts", "class TerminalStateError extends Error {", "enum Bogus { A } class TerminalStateError extends Error {")], "test/strip-types.test.ts", "kill"),

    ("agents.3 broadcast sends events to unauthenticated sockets too", "agents",
     [("packages/agents/src/server.ts", "for (const socket of this.#authenticatedSockets) {", "for (const socket of this.#sockets) {")], "test/terminal-server.test.ts", "kill"),

    ("agents.4 slow client backlog guard removed", "agents",
     [("packages/agents/src/server.ts", "if (socket.writableLength > this.#maxClientBacklog) {", "if (false as boolean) {")], "test/terminal-server.test.ts", "kill"),

    ("agents.5 workspace.delete does not kill its terminals", "agents",
     [("packages/agents/src/handlers.ts", "await s.pty.killWorkspace(p.workspaceId);", "// no killWorkspace")], "test/terminal-server.test.ts", "kill"),

    ("agents.6 scrollback truncation removed", "agents",
     [("packages/agents/src/handlers.ts", "return truncateScrollback(full);", "return { data: full, truncated: false };")], "test/terminal-server.test.ts", "kill"),

    ("agents.7 agent.ask comm connection check removed", "agents",
     [("packages/agents/src/handlers.ts", "if (!isConnected) {", "if (false as boolean) {")], "test/agent-cli.test.ts", "kill"),

    ("desktop.1 window sandbox off", "desktop",
     [("apps/desktop/src/main.ts", "sandbox: true,", "sandbox: false,")], "test/security.test.ts", "kill"),
    ("desktop.2 IPC accepts any sender", "desktop",
     [("apps/desktop/src/security.ts", "return isTrustedUrl(frame.url);", "return true;")], "test/security.test.ts", "kill"),
    ("desktop.3 path traversal: BOTH checks removed", "desktop",
     [("apps/desktop/src/security.ts", 'if (relative.includes("\\\\") || relative.includes("\\0")) return notFound();', ""),
      ("apps/desktop/src/security.ts", "if (!full.startsWith(base + sep)) return notFound();", "")], "test/protocol-handler.test.ts", "kill"),
    # Deliberately redundant: every backslash spelling that gets past the URL parser is ALSO stopped by the
    # containment check, so removing the backslash line alone changes nothing observable.
    ("desktop.3a path traversal: only the backslash check removed (the containment check still holds)", "desktop",
     [("apps/desktop/src/security.ts", 'if (relative.includes("\\\\") || relative.includes("\\0")) return notFound();', "")], "test/protocol-handler.test.ts", "survive"),
    # NOT redundant: `..%2f` decodes to a forward slash, which the backslash check does not cover.
    ("desktop.3b path traversal: only the containment (startsWith) check removed", "desktop",
     [("apps/desktop/src/security.ts", "if (!full.startsWith(base + sep)) return notFound();", "")], "test/protocol-handler.test.ts", "kill"),
    ("desktop.3c path containment compares by prefix without the separator (renderer-evil passes)", "desktop",
     [("apps/desktop/src/security.ts", "if (!full.startsWith(base + sep)) return notFound();", "if (!full.startsWith(base)) return notFound();")], "test/protocol-handler.test.ts", "kill"),
    ("desktop.4 no CSP header on served files", "desktop",
     [("apps/desktop/src/security.ts", '  "Content-Security-Policy": CONTENT_SECURITY_POLICY,\n', "")], "test/security.test.ts", "kill"),
    ("desktop.5 session no longer cancels network requests", "desktop",
     [("apps/desktop/src/security.ts", "callback({ cancel: true }),", "callback({}),")], "test/security.test.ts", "kill"),
    ("desktop.6 will-navigate guard removed", "desktop",
     [("apps/desktop/src/main.ts", '  wc.on("will-navigate", keepInside);\n', "")], "test/security.test.ts", "kill"),
    ("desktop.7 preload coerces any value to a method name", "desktop",
     [("apps/desktop/src/preload.cjs", 'typeof method === "string" ? method : null', "String(method)")], "test/security.test.ts", "kill"),
    ("desktop.8 window.open allowed", "desktop",
     [("apps/desktop/src/main.ts", 'wc.setWindowOpenHandler(() => ({ action: "deny" }));', 'wc.setWindowOpenHandler(() => ({ action: "allow" }));')], "test/security.test.ts", "kill"),
    ("desktop.9 relay forwards any method name", "desktop",
     [("apps/desktop/src/rpc.ts", 'if (typeof method !== "string" || !Object.hasOwn(methods, method)) {', 'if (typeof method !== "string") {')], "test/security.test.ts", "kill"),
    ("desktop.10 no automatic reconnect to the daemon", "desktop",
     [("apps/desktop/src/daemon.ts", "if (!client.closed) return client;", "return client;")], "test/security.test.ts", "kill"),
    ("desktop.11 renderer crash is not reloaded", "desktop",
     [("apps/desktop/src/main.ts", "    wc.reload();\n", "")], "test/continuity.test.ts", "kill"),
    ("desktop.12 active workspace is not remembered", "desktop",
     [("apps/desktop/renderer/app.js", 'await call("appState.set", { key: "activeWorkspaceId", value: id });', "")], "test/continuity.test.ts", "kill"),
    ("desktop.13 camera is never saved", "desktop",
     [("apps/desktop/renderer/app.js", 'await call("workspace.setCamera", { workspaceId, x, y, zoom });', "")], "test/continuity.test.ts", "kill"),
    ("desktop.14 onEvent bridge removed from preload", "desktop",
     [("apps/desktop/src/preload.cjs", 'onEvent: (callback) => {', 'onEvent_disabled: (callback) => {')], "test/security.test.ts", "kill"),
]


def run_tests(pkg: str, test_file: str) -> tuple[bool, list[str]]:
    proc = subprocess.run(
        ["pnpm", "exec", "vitest", "run", test_file],
        cwd=PKG[pkg], capture_output=True, text=True, encoding="utf-8", errors="replace",
        shell=(sys.platform == "win32"), timeout=900,
    )
    out = (proc.stdout or "") + (proc.stderr or "")
    failed = sorted(set(re.findall(r"^\s+×\s+(.+?)\s+\d+ms", out, flags=re.M)))
    return proc.returncode == 0, failed


def main() -> int:
    only = sys.argv[1] if len(sys.argv) > 1 else ""
    surprises = []
    for name, pkg, edits, test, expect in M:
        if only and not name.startswith(only):
            continue
        originals = {}
        bad = False
        for rel, old, _new in edits:
            path = ROOT / rel
            # Bytes in, bytes out: text mode would rewrite line endings on Windows and leave the tree "modified".
            content = path.read_bytes().decode("utf-8")
            originals.setdefault(rel, content)
            norm_old = old.replace("\n", "\r\n") if "\r\n" in content and "\r\n" not in old else old
            if originals[rel].count(norm_old) != 1:
                print(f"!! {name}: snippet found {originals[rel].count(norm_old)} times in {rel}, expected 1 -- fix the script")
                bad = True
        if bad:
            surprises.append(name)
            continue
        try:
            texts = dict(originals)
            for rel, old, new in edits:
                norm_old = old.replace("\n", "\r\n") if "\r\n" in texts[rel] and "\r\n" not in old else old
                norm_new = new.replace("\n", "\r\n") if "\r\n" in texts[rel] and "\r\n" not in new else new
                texts[rel] = texts[rel].replace(norm_old, norm_new, 1)
            for rel, text in texts.items():
                (ROOT / rel).write_bytes(text.encode("utf-8"))
            passed, failed = run_tests(pkg, test)
        finally:
            for rel, text in originals.items():
                (ROOT / rel).write_bytes(text.encode("utf-8"))
        killed = not passed
        verdict = "killed  " if killed else "SURVIVED"
        ok = killed == (expect == "kill")
        flag = "" if ok else "   <-- UNEXPECTED"
        detail = ("; ".join(failed) if failed else "(suite failed to run: compile error?)") if killed else "(all tests still pass)"
        print(f"{verdict}  {name}  [expected: {expect}]{flag}\n          -> {detail}")
        if not ok:
            surprises.append(name)
    print()
    if surprises:
        print(f"{len(surprises)} unexpected result(s): " + "; ".join(surprises))
    else:
        print("every mutation behaved as expected")
    return 1 if surprises else 0


if __name__ == "__main__":
    sys.exit(main())
