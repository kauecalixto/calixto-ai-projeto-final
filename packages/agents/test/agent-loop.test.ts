import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_MAX_TURNS, HARD_MAX_TURNS, MAX_TOOL_CALLS_PER_TURN, createWorkspaceTools, runAgentLoop } from "../src/loop/index.ts";
import { call, cleanWorkspaces, everythingSeen, makeWorkspace, say, scripted, use } from "./loop-helpers.ts";

afterEach(cleanWorkspaces);

const SECRET = "sk-test1234567890abcdefghijkl";

describe("loop do agente: modelo -> ferramenta -> modelo", () => {
  it("executa a ferramenta pedida, devolve o resultado ao modelo e termina quando ele responde sem ferramenta", async () => {
    const root = makeWorkspace({ "notas.txt": "reunião na terça às 10h" });
    const model = scripted("fake/a", (_req, n) => (n === 0 ? use(call("c1", "read_file", { path: "notas.txt" })) : say("A reunião é terça às 10h.")));
    const r = await runAgentLoop({ model, tools: createWorkspaceTools(root), prompt: "quando é a reunião?" });
    expect(r.status).toBe("done");
    expect(r.answer).toBe("A reunião é terça às 10h.");
    expect(r.turns).toBe(2);
    expect(r.toolLog).toHaveLength(1);
    expect(r.toolLog[0]).toMatchObject({ tool: "read_file", ok: true, turn: 1 });
    // o segundo pedido ao modelo carrega o resultado da ferramenta, ligado ao id da chamada
    const last = model.requests[1]!.messages.at(-1)!;
    expect(last.role).toBe("tool");
    expect(last.role === "tool" && last.toolCallId).toBe("c1");
    expect(last.content).toContain("reunião na terça às 10h");
  });

  it("LIMITE: um modelo que nunca para é cortado em maxTurns (nada de loop infinito)", async () => {
    const root = makeWorkspace({ "a.txt": "x" });
    const model = scripted("fake/loop", () => use(call("c", "list_files", {})));
    const r = await runAgentLoop({ model, tools: createWorkspaceTools(root), prompt: "x", maxTurns: 3 });
    expect(r.status).toBe("max_turns");
    expect(model.requests).toHaveLength(3);
    expect(r.toolLog).toHaveLength(3);
  });

  it("LIMITE: o padrão é 8 turnos e um pedido de 999 vira o teto duro de 20", async () => {
    const root = makeWorkspace({ "a.txt": "x" });
    const spin = () => scripted("fake/loop", () => use(call("c", "list_files", {})));
    const m1 = spin();
    await runAgentLoop({ model: m1, tools: createWorkspaceTools(root), prompt: "x" });
    expect(m1.requests).toHaveLength(DEFAULT_MAX_TURNS);
    const m2 = spin();
    await runAgentLoop({ model: m2, tools: createWorkspaceTools(root), prompt: "x", maxTurns: 999 });
    expect(m2.requests).toHaveLength(HARD_MAX_TURNS);
    const m3 = spin();
    await runAgentLoop({ model: m3, tools: createWorkspaceTools(root), prompt: "x", maxTurns: 0 });
    expect(m3.requests).toHaveLength(1);
  });

  it("ferramenta inexistente é recusada, registrada e o loop continua (o modelo vê a recusa)", async () => {
    const root = makeWorkspace({ "a.txt": "x" });
    const model = scripted("fake/a", (_r, n) => (n === 0 ? use(call("c1", "delete_everything", { path: "." })) : say("ok")));
    const r = await runAgentLoop({ model, tools: createWorkspaceTools(root), prompt: "x" });
    expect(r.status).toBe("done");
    expect(r.toolLog[0]).toMatchObject({ tool: "delete_everything", ok: false, refusedReason: "ferramenta fora da lista" });
    expect(everythingSeen(model)).toContain("a ferramenta 'delete_everything' não existe");
  });

  it("argumentos inválidos (faltando, tipo errado, campo extra, JSON quebrado) são recusados e registrados", async () => {
    const root = makeWorkspace({ "a.txt": "x" });
    const bad: unknown[] = [{}, { path: 42 }, { path: "a.txt", extra: 1 }, { __invalidJson: "{oops" }, "texto solto", null];
    for (const args of bad) {
      const model = scripted("fake/a", (_r, n) => (n === 0 ? use(call("c1", "read_file", args)) : say("fim")));
      const r = await runAgentLoop({ model, tools: createWorkspaceTools(root), prompt: "x" });
      expect(r.toolLog[0], JSON.stringify(args)).toMatchObject({ ok: false, refusedReason: "argumentos inválidos" });
      expect(r.status).toBe("done");
    }
  });

  it("erro dentro da ferramenta (arquivo inexistente) volta ao modelo como texto; o loop não quebra", async () => {
    const root = makeWorkspace({});
    const model = scripted("fake/a", (_r, n) => (n === 0 ? use(call("c1", "read_file", { path: "nao-existe.txt" })) : say("não achei")));
    const r = await runAgentLoop({ model, tools: createWorkspaceTools(root), prompt: "x" });
    expect(r.status).toBe("done");
    expect(r.toolLog[0]).toMatchObject({ ok: false });
    expect(r.toolLog[0]!.preview).toContain("não existe");
  });

  it(`mais de ${MAX_TOOL_CALLS_PER_TURN} chamadas no mesmo turno: as excedentes são recusadas`, async () => {
    const root = makeWorkspace({ "a.txt": "x" });
    const six = Array.from({ length: 6 }, (_, i) => call(`c${i}`, "list_files", {}));
    const model = scripted("fake/a", (_r, n) => (n === 0 ? use(...six) : say("fim")));
    const r = await runAgentLoop({ model, tools: createWorkspaceTools(root), prompt: "x" });
    expect(r.toolLog.filter((e) => e.ok)).toHaveLength(MAX_TOOL_CALLS_PER_TURN);
    expect(r.toolLog.filter((e) => e.refusedReason === "limite por turno")).toHaveLength(2);
  });

  it("falha do modelo vira status model_error, sem lançar, e a chave de API não vaza na mensagem", async () => {
    const root = makeWorkspace({});
    const model = scripted("fake/a", () => {
      throw new Error(`HTTP 401 chave inválida ${SECRET}`);
    });
    const r = await runAgentLoop({ model, tools: createWorkspaceTools(root), prompt: "x" });
    expect(r.status).toBe("model_error");
    expect(r.error).toContain("HTTP 401");
    expect(r.error).not.toContain(SECRET);
  });

  it("o log guarda argumentos e prévia SEM segredos", async () => {
    const root = makeWorkspace({ "cfg.txt": `chave=${SECRET}` });
    const model = scripted("fake/a", (_r, n) => (n === 0 ? use(call("c1", "read_file", { path: "cfg.txt" })) : say("fim")));
    const r = await runAgentLoop({ model, tools: createWorkspaceTools(root), prompt: "x" });
    expect(JSON.stringify(r.toolLog)).not.toContain(SECRET);
  });

  it("emite eventos de turno, de cada ferramenta e de fim", async () => {
    const root = makeWorkspace({ "a.txt": "x" });
    const kinds: string[] = [];
    const model = scripted("fake/a", (_r, n) => (n === 0 ? use(call("c1", "list_files", {})) : say("fim")));
    await runAgentLoop({ model, tools: createWorkspaceTools(root), prompt: "x", onEvent: (e) => kinds.push(e.kind) });
    expect(kinds).toEqual(["turn", "tool", "turn", "end"]);
  });
});

describe("ferramentas: somente leitura e confinadas ao workspace", () => {
  const run = async (root: string, tool: string, args: unknown) => {
    const model = scripted("fake/a", (_r, n) => (n === 0 ? use(call("c1", tool, args)) : say("fim")));
    const r = await runAgentLoop({ model, tools: createWorkspaceTools(root), prompt: "x" });
    return { entry: r.toolLog[0]!, seen: everythingSeen(model) };
  };

  it("não existe ferramenta de escrita, execução ou rede", () => {
    const names = createWorkspaceTools(makeWorkspace({})).map((t) => t.spec.name).sort();
    expect(names).toEqual(["list_files", "read_file", "scan_secrets"]);
  });

  it("path traversal ../ é negado", async () => {
    const root = makeWorkspace({ "a.txt": "x" });
    for (const path of ["../fora.txt", "..\\fora.txt", "sub/../../fora.txt"]) {
      const { entry } = await run(root, "read_file", { path });
      expect(entry.ok, path).toBe(false);
    }
  });

  it("caminho absoluto fora do workspace é negado", async () => {
    const root = makeWorkspace({ "a.txt": "x" });
    const outside = makeWorkspace({ "segredo.txt": "CONTEUDO-DE-FORA" });
    const { entry, seen } = await run(root, "read_file", { path: join(outside, "segredo.txt") });
    expect(entry.ok).toBe(false);
    expect(seen).not.toContain("CONTEUDO-DE-FORA");
  });

  it("atalho (link simbólico/junção) para fora do workspace é negado", async () => {
    const outside = makeWorkspace({ "segredo.txt": "CONTEUDO-DE-FORA" });
    const root = mkdtempSync(join(tmpdir(), "calixto-loop-link-"));
    symlinkSync(outside, join(root, "atalho"), "junction");
    const { entry, seen } = await run(root, "read_file", { path: "atalho/segredo.txt" });
    expect(entry.ok).toBe(false);
    expect(seen).not.toContain("CONTEUDO-DE-FORA");
  });

  it("read_file mascara segredos que estão no meio do texto", async () => {
    const root = makeWorkspace({ "cfg.txt": `host=x\nchave=${SECRET}\nfim` });
    const { entry, seen } = await run(root, "read_file", { path: "cfg.txt" });
    expect(entry.ok).toBe(true);
    expect(seen).not.toContain(SECRET);
    expect(seen).toContain("REDACTED");
  });

  it("read_file nega .env e chaves privadas (o modelo nunca vê credenciais)", async () => {
    const root = makeWorkspace({ ".env": `API_KEY=${SECRET}`, "deploy/id_rsa": "-----BEGIN", "cert.pem": "x" });
    for (const path of [".env", "deploy/id_rsa", "cert.pem"]) {
      const { entry, seen } = await run(root, "read_file", { path });
      expect(entry.ok, path).toBe(false);
      expect(seen).not.toContain(SECRET);
    }
  });

  it("read_file também nega .git/config (URL com token), .aws, .ssh, .npmrc, .pypirc, credenciais e keystores", async () => {
    const root = makeWorkspace({
      ".git/config": `[remote "origin"]
	url = https://user:${SECRET}@example.com/r.git`,
      ".aws/credentials": `aws_secret_access_key = ${SECRET}`,
      "app/.ssh/known": SECRET,
      ".pypirc": `password: ${SECRET}`,
      "infra/prod.tfvars": `token = "${SECRET}"`,
      "android/release.keystore": SECRET,
      "credentials.json": SECRET,
      "docs/ok.txt": "texto comum",
    });
    for (const path of [".git/config", ".aws/credentials", "app/.ssh/known", ".pypirc", "infra/prod.tfvars", "android/release.keystore", "credentials.json"]) {
      const { entry, seen } = await run(root, "read_file", { path });
      expect(entry.ok, path).toBe(false);
      expect(seen, path).not.toContain(SECRET);
    }
    expect((await run(root, "read_file", { path: "docs/ok.txt" })).entry.ok).toBe(true); // o resto continua legível
  });

  it("scan_secrets aponta as linhas e nunca devolve o segredo (funciona até no .env)", async () => {
    const root = makeWorkspace({ ".env": `A=1\nAPI_KEY=${SECRET}\nB=2` });
    const { entry, seen } = await run(root, "scan_secrets", { path: ".env" });
    expect(entry.ok).toBe(true);
    expect(entry.preview).toContain("2");
    expect(seen).not.toContain(SECRET);
  });

  it("list_files lista o diretório e recusa arquivo", async () => {
    const root = makeWorkspace({ "src/a.ts": "1", "src/b.ts": "2", "README.md": "r" });
    const ok = await run(root, "list_files", { path: "src" });
    expect(ok.seen).toContain("src/a.ts");
    expect(ok.seen).toContain("src/b.ts");
    const bad = await run(root, "list_files", { path: "README.md" });
    expect(bad.entry.ok).toBe(false);
  });

  it("saída enorme é cortada antes de ir ao modelo", async () => {
    const root = makeWorkspace({ "grande.txt": "a".repeat(50_000) });
    const { entry, seen } = await run(root, "read_file", { path: "grande.txt" });
    expect(entry.ok).toBe(true);
    expect(seen).toContain("cortado");
    expect(seen.length).toBeLessThan(12_000);
  });
});
