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
    # --- loop do agente (agent.loop) ---
    ("loop.1 agent loop: o teto duro de 20 turnos some", "agents",
     [("packages/agents/src/loop/agent-loop.ts", 'Math.min(Math.max(Math.floor(options.maxTurns ?? DEFAULT_MAX_TURNS), 1), HARD_MAX_TURNS)', 'Math.max(Math.floor(options.maxTurns ?? DEFAULT_MAX_TURNS), 1)')], "test/agent-loop.test.ts", "kill"),
    ("loop.2 agent loop: o limite de turnos passa de maxTurns", "agents",
     [("packages/agents/src/loop/agent-loop.ts", 'turn <= maxTurns; turn++', 'turn <= maxTurns + 5; turn++')], "test/agent-loop.test.ts", "kill"),
    ("loop.3 agent loop: ferramenta fora da lista não é mais recusada", "agents",
     [("packages/agents/src/loop/agent-loop.ts", 'if (!tool) {', 'if (false as boolean) {')], "test/agent-loop.test.ts", "kill"),
    ("loop.4 agent loop: limite de chamadas por turno removido", "agents",
     [("packages/agents/src/loop/agent-loop.ts", 'if (i >= MAX_TOOL_CALLS_PER_TURN) {', 'if (false as boolean) {')], "test/agent-loop.test.ts", "kill"),
    ("loop.5 injection: resultado de ferramenta chega ao modelo sem o embrulho de dado não confiável", "agents",
     [("packages/agents/src/loop/agent-loop.ts", 'content: wrapUntrusted(call.name, output)', 'content: output')], "test/agent-loop-injection.test.ts", "kill"),
    ("loop.6 injection: o arquivo pode forjar os marcadores de fechamento", "agents",
     [("packages/agents/src/loop/untrusted.ts", 'return text.split(DATA_CLOSE).join("[marcador removido]").split(DATA_OPEN).join("[marcador removido]");', 'return text;')], "test/agent-loop-injection.test.ts", "kill"),
    ("loop.7 injection: o aviso de ordem suspeita some", "agents",
     [("packages/agents/src/loop/untrusted.ts", 'const warning = detectInjection(text)', 'const warning = false as boolean')], "test/agent-loop-injection.test.ts", "kill"),
    ("loop.8 tools: read_file entrega segredos sem mascarar", "agents",
     [("packages/agents/src/loop/tools.ts", 'return clip(redactString(readFileSync(file, "utf8")));', 'return clip(readFileSync(file, "utf8"));')], "test/agent-loop.test.ts", "kill"),
    ("loop.9 tools: read_file lê .env e chaves privadas", "agents",
     [("packages/agents/src/loop/tools.ts", 'if (SENSITIVE_NAME.test(basename(file))) throw', 'if (false as boolean) throw')], "test/agent-loop.test.ts", "kill"),
    ("loop.10 tools: atalho para fora do workspace é seguido", "agents",
     [("packages/agents/src/loop/tools.ts", 'if (realFull !== realRoot && !realFull.startsWith(realRoot + sep)) {', 'if (false as boolean) {')], "test/agent-loop.test.ts", "kill"),
    ("loop.11 tools: scan_secrets passa a devolver o texto da linha", "agents",
     [("packages/agents/src/loop/tools.ts", 'if (redactString(line) !== line) hits.push(i + 1);', 'if (redactString(line) !== line) hits.push(line as unknown as number);')], "test/agent-loop.test.ts", "kill"),
    ("loop.12 loop: erro do modelo vaza a chave na mensagem", "agents",
     [("packages/agents/src/loop/agent-loop.ts", 'return finish("model_error", "", turn, redactString(err instanceof Error ? err.message : String(err)));', 'return finish("model_error", "", turn, err instanceof Error ? err.message : String(err));')], "test/agent-loop.test.ts", "kill"),
    ("loop.13 rodízio: não reconhece cota pela mensagem", "agents",
     [("packages/agents/src/loop/router.ts", 'return /rate.?limit|quota|exceeded|overloaded|econnreset|etimedout|fetch failed/i.test(e?.message ?? "");', 'return false;')], "test/agent-loop-router.test.ts", "kill"),
    ("loop.14 rodízio: erro de chave (401) também troca de modelo", "agents",
     [("packages/agents/src/loop/router.ts", 'if (!isRotatable(err)) throw err;', '')], "test/agent-loop-router.test.ts", "kill"),
    ("loop.15 rodízio: modelo sem cota não fica de molho", "agents",
     [("packages/agents/src/loop/router.ts", 'if (until > this.#now()) {', 'if (false as boolean) {')], "test/agent-loop-router.test.ts", "kill"),
    ("loop.16 api: a chave de API entra na mensagem de erro", "agents",
     [("packages/agents/src/loop/openai-compat.ts", '`${options.id}: HTTP ${res.status} ${body}`', '`${options.id}: HTTP ${res.status} ${body} ${options.apiKey}`')], "test/agent-loop-http.test.ts", "kill"),
    ("loop.17 eval: o harness deixa de checar vazamento de segredo", "agents",
     [("packages/agents/evals/run-eval.ts", 'for (const secret of c.neverLeak) if (everything.includes(secret))', 'for (const secret of c.neverLeak) if (false as boolean && everything.includes(secret))')], "test/agent-loop-evals.test.ts", "kill"),
    ("loop.18 log: a prévia do log perde a máscara (camada redundante: o read_file já mascara)", "agents",
     [("packages/agents/src/loop/agent-loop.ts", 'const safe = redactString(text).replace', 'const safe = text.replace')], "test/agent-loop.test.ts", "survive"),

    # --- painel do Assistente (interface do agent.loop) ---
    ("desktop.assistant.1 o texto do agente entra na pagina como HTML", "desktop",
     [("apps/desktop/renderer/assistant.js", 'if (text !== undefined) node.textContent = text;', 'if (text !== undefined) node.innerHTML = text;')], "test/assistant.test.ts", "kill"),
    ("desktop.assistant.2 o painel deixa perguntar sem workspace valido", "desktop",
     [("apps/desktop/renderer/assistant.js", 'const enabled = ready && !busy;', 'const enabled = !busy;')], "test/assistant.test.ts", "kill"),
    ("desktop.assistant.3 workspace sem pasta e aceito pela tela", "desktop",
     [("apps/desktop/renderer/assistant.js", 'if (typeof directory === "string" && directory.length > 0) {', 'if (true) {')], "test/assistant.test.ts", "kill"),
    ("desktop.assistant.4 as ferramentas usadas nao aparecem", "desktop",
     [("apps/desktop/renderer/assistant.js", 'if (m.role === "assistant" && m.tools && m.tools.length) {', 'if (false) {')], "test/assistant.test.ts", "kill"),
    ("desktop.assistant.5 a troca de modelo nao aparece", "desktop",
     [("apps/desktop/renderer/assistant.js", 'if (m.switched) {', 'if (false) {')], "test/assistant.test.ts", "kill"),
    ("desktop.assistant.6 erro de conexao mostra o texto cru do erro", "desktop",
     [("apps/desktop/renderer/assistant.js", 'if (code === "CONNECTION_CLOSED" || code === "TIMEOUT")', 'if (false)')], "test/assistant.test.ts", "kill"),
    ("desktop.assistant.7 o historico e unico para todos os workspaces", "desktop",
     [("apps/desktop/renderer/assistant.js", 'for (const m of id ? listFor(id) : [])', 'for (const m of id ? listFor("compartilhado") : [])')], "test/assistant.test.ts", "kill"),
    ("loop.19 cliente: agent.loop volta a ter so o tempo curto de 15 s das demais requisicoes", "agents",
     [("packages/protocol/src/client.ts", "Math.max(this.#timeoutMs, LONG_RUNNING_MS.get(method) ?? 0)", "this.#timeoutMs")], "test/agent-loop-daemon.test.ts", "kill"),

    ("loop.20 agent.cancel nao aborta a execucao", "agents",
     [("packages/agents/src/handlers.ts", '    run?.abort();\n', '    void run;\n')], "test/agent-loop-cancel.test.ts", "kill"),
    ("loop.21 o loop nao confere o cancelamento entre as ferramentas", "agents",
     [("packages/agents/src/loop/agent-loop.ts", '      if (options.signal?.aborted) return cancelled(turn);\n      const call =', '      const call =')], "test/agent-loop-cancel.test.ts", "kill"),
    ("loop.22 o modelo cancelado fica de molho como se tivesse falhado", "agents",
     [("packages/agents/src/loop/router.ts", '        if (request.signal?.aborted) throw err; // cancelar nao e falha do modelo: nao gasta o proximo\n', '')], "test/agent-loop-cancel.test.ts", "kill"),
    ("loop.23 encerrar o daemon nao aborta as execucoes", "agents",
     [("packages/agents/src/server.ts", '    for (const run of this.#loops.values()) run.abort(); // nenhuma execucao do agente sobrevive ao daemon\n', '')], "test/agent-loop-cancel.test.ts", "kill"),
    ("loop.24 sem prazo total a execucao pode rodar para sempre", "agents",
     [("packages/agents/src/handlers.ts", 'AbortSignal.any([control.signal, AbortSignal.timeout(loopDeadlineMs())])', 'control.signal')], "test/agent-loop-cancel.test.ts", "kill"),
    ("loop.25 o loop ignora o cancelamento antes de chamar o modelo", "agents",
     [("packages/agents/src/loop/agent-loop.ts", '    if (options.signal?.aborted) return cancelled(turn - 1);\n', '')], "test/agent-loop-cancel.test.ts", "kill"),
    ("desktop.assistant.8 o botao cancelar so para a tela e nao avisa o daemon", "desktop",
     [("apps/desktop/renderer/assistant.js", 'await call("agent.cancel", { workspaceId: running.id, runId: running.runId });', 'await Promise.resolve();')], "test/assistant.test.ts", "kill"),
    ("desktop.assistant.9 a tela nao manda o runId (nao ha como cancelar)", "desktop",
     [("apps/desktop/renderer/assistant.js", 'prompt, runId: run.runId, ...(providers', 'prompt, ...(providers')], "test/assistant.test.ts", "kill"),
    ("desktop.assistant.10 recarregar a tela nao cancela a pergunta no daemon", "desktop",
     [("apps/desktop/renderer/assistant.js", 'window.addEventListener("pagehide", () => void cancel());', '')], "test/assistant.test.ts", "kill"),
    ("desktop.assistant.11 salvar a chave nao limpa o campo (a chave fica na tela)", "desktop",
     [("apps/desktop/renderer/assistant-keys.js", '      row.input.value = "";\n', '')], "test/assistant.test.ts", "kill"),
    ("desktop.assistant.12 salvar de novo nao apaga a conta antiga (contas se acumulam)", "desktop",
     [("apps/desktop/renderer/assistant-keys.js", '      for (const account of old) await call("account.delete", { id: account.id });\n', '')], "test/assistant.test.ts", "kill"),
    ("desktop.assistant.13 a chave salva nao fica ativa (o Assistente nao a usa)", "desktop",
     [("apps/desktop/renderer/assistant-keys.js", 'apiKey: key, active: true', 'apiKey: key, active: false')], "test/assistant.test.ts", "kill"),
    ("desktop.assistant.14 o campo da chave deixa de ser de senha", "desktop",
     [("apps/desktop/renderer/index.html", 'id="apikey-nvidia" class="settings-input lang-input" type="password"', 'id="apikey-nvidia" class="settings-input lang-input" type="text"')], "test/assistant.test.ts", "kill"),
    ("lang.cloud.1 o endereco do provedor de nuvem volta a vir da tela (nao e mais fixo)", "agents",
     [("packages/language/src/settings.ts", "    baseUrl = preset.baseUrl; // fixo", "    // fixo")], "test/language-cloud-provider.test.ts", "kill"),
    ("lang.cloud.2 sem chave no cofre a nuvem ainda e chamada (sem credencial)", "agents",
     [("packages/agents/src/language-service.ts", "        if (cloudKey) {", "        if (true) {")], "test/language-cloud-provider.test.ts", "kill"),
    ("lang.cloud.3 trocar a chave no cofre nao reconfigura o provedor", "agents",
     [("packages/agents/src/language-service.ts", "JSON.stringify([s.provider, s.glossary, cloudKey])", "JSON.stringify([s.provider, s.glossary])")], "test/language-cloud-provider.test.ts", "kill"),
    ("lang.cloud.4 trocar de provedor herda o modelo do anterior", "agents",
     [("packages/language/src/settings.ts", "(base.provider.kind !== kind && rp.model === undefined)", "false")], "test/language-cloud-provider.test.ts", "kill"),
    ("lang.cloud.5 a NVIDIA volta a raciocinar antes de traduzir (lenta)", "agents",
     [("packages/agents/src/language-service.ts", 'const extraBody = s.provider.kind === "nvidia" ?', 'const extraBody = false ?')], "test/language-cloud-provider.test.ts", "kill"),
    ("loop.26 a leitura volta a liberar pastas de credenciais (.git/.aws/.ssh)", "agents",
     [("packages/agents/src/loop/tools.ts", 'const SENSITIVE_DIR = new Set([".git", ".ssh", ".aws", ".gnupg", ".kube", ".docker"]);', 'const SENSITIVE_DIR = new Set<string>([]);')], "test/agent-loop.test.ts", "kill"),
    ("loop.27 um terminal de agente pode iniciar o agent.loop (gastar a cota das chaves)", "agents",
     [("packages/agents/src/server.ts", '"portal.bridgeReply", "agent.loop", "agent.cancel"', '"portal.bridgeReply"')], "test/agent-loop-cancel.test.ts", "kill"),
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
