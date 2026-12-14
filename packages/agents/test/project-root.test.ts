import { afterEach, describe, expect, it } from "vitest";
import { openDatabase, createContext } from "@calixto/core";
import { AgentsClient } from "@calixto/protocol/client";
import { AgentsDaemon } from "../src/index.ts";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function start() {
  const dir = mkdtempSync(join(tmpdir(), "calixto-root-test-"));
  const db = openDatabase(join(dir, "t.db"));
  const token = randomBytes(32).toString("hex");
  const daemon = new AgentsDaemon({ ctx: createContext(db), token });
  const pipe = await daemon.listen();
  const client = await AgentsClient.connect(pipe, token);
  cleanups.push(async () => {
    await client.close();
    await daemon.close();
    try {
      db.close();
    } catch {
      // ignore
    }
    rmSync(dir, { recursive: true, force: true });
  });
  return client;
}
const tmp = (prefix: string) => {
  const d = mkdtempSync(join(tmpdir(), prefix));
  cleanups.push(() => rmSync(d, { recursive: true, force: true }));
  return d;
};

describe("Raiz do projeto: arquivos e git partem da PASTA DO PROJETO, nunca do diretório do daemon", () => {
  it("projeto sem pasta recusa arquivos e git com um erro claro (não cai em process.cwd())", async () => {
    const c = await start();
    const ws = await c.request("workspace.create", { name: "Sem pasta" });
    for (const [method, params] of [
      ["file.list", { workspaceId: ws.id, path: "." }],
      ["file.read", { workspaceId: ws.id, path: "package.json" }],
      ["file.write", { workspaceId: ws.id, path: "x.txt", content: "x" }],
      ["git.status", { workspaceId: ws.id }],
    ] as const) {
      await expect(c.request(method, params as never)).rejects.toThrow(/NO_PROJECT_DIRECTORY/);
    }
    expect(existsSync(join(process.cwd(), "x.txt"))).toBe(false);
  });

  it("lista, lê e grava dentro da pasta do projeto; fora dela é recusado", async () => {
    const c = await start();
    const dir = tmp("calixto-proj-");
    mkdirSync(join(dir, "src"));
    writeFileSync(join(dir, "README.md"), "# Meu projeto");
    writeFileSync(join(dir, "src", "main.ts"), "export {}");
    const outside = join(tmp("calixto-outside-"), "segredo.txt");
    writeFileSync(outside, "FORA");
    const ws = await c.request("workspace.create", { name: "Com pasta", directory: dir });

    const root = await c.request("file.list", { workspaceId: ws.id, path: "." });
    expect(root.root).toBe(dir);
    expect(root.items.map((i) => [i.name, i.isDirectory, i.path]).sort()).toEqual([["README.md", false, "README.md"], ["src", true, "src"]]);
    expect(root.items.some((i) => i.name === "package.json")).toBe(false); // o cwd do daemon não vaza para a lista
    const sub = await c.request("file.list", { workspaceId: ws.id, path: "src" });
    expect(sub.items.map((i) => i.path)).toEqual(["src/main.ts"]);

    expect((await c.request("file.read", { workspaceId: ws.id, path: "src/main.ts" })).content).toBe("export {}");
    await c.request("file.write", { workspaceId: ws.id, path: "novo.txt", content: "oi" });
    expect(readFileSync(join(dir, "novo.txt"), "utf8")).toBe("oi");

    for (const bad of ["../segredo.txt", "..\\..\\x", outside, "src/../../x"]) {
      await expect(c.request("file.read", { workspaceId: ws.id, path: bad })).rejects.toThrow();
      await expect(c.request("file.write", { workspaceId: ws.id, path: bad, content: "x" })).rejects.toThrow();
    }
    expect(readFileSync(outside, "utf8")).toBe("FORA");
  });

  it("git.status e git.log olham o repositório da pasta do projeto", async () => {
    try {
      execFileSync("git", ["--version"], { stdio: "ignore" });
    } catch {
      console.log("git indisponível: teste pulado");
      return;
    }
    const c = await start();
    const dir = tmp("calixto-git-");
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir, stdio: "ignore" });
    git("init", "-q", "-b", "principal");
    writeFileSync(join(dir, "a.txt"), "1");
    git("add", ".");
    git("commit", "-q", "-m", "primeiro commit");
    writeFileSync(join(dir, "a.txt"), "2");
    const ws = await c.request("workspace.create", { name: "Git", directory: dir });
    const status = await c.request("git.status", { workspaceId: ws.id });
    expect(status).toMatchObject({ available: true, branch: "principal", clean: false });
    expect(status.modifiedFiles.map((f) => f.path)).toEqual(["a.txt"]);
    expect((await c.request("git.log", { workspaceId: ws.id })).commits.map((x) => x.message)).toEqual(["primeiro commit"]);
  });

  it("git.status em repositório recém-criado (sem commits) devolve só o nome da branch", async () => {
    try {
      execFileSync("git", ["--version"], { stdio: "ignore" });
    } catch {
      console.log("git indisponível: teste pulado");
      return;
    }
    const c = await start();
    const dir = tmp("calixto-gitnovo-");
    execFileSync("git", ["init", "-q", "-b", "principal"], { cwd: dir });
    const ws = await c.request("workspace.create", { name: "Novo repo", directory: dir });
    expect(await c.request("git.status", { workspaceId: ws.id })).toMatchObject({ available: true, branch: "principal", clean: true });
  });

  it("trocar a pasta do projeto muda a raiz; pasta inválida é recusada; pasta apagada tem erro próprio", async () => {
    const c = await start();
    const a = tmp("calixto-a-");
    const b = tmp("calixto-b-");
    writeFileSync(join(a, "so-no-a.txt"), "a");
    writeFileSync(join(b, "so-no-b.txt"), "b");
    const ws = await c.request("workspace.create", { name: "Troca", directory: a });
    expect((await c.request("file.list", { workspaceId: ws.id })).items.map((i) => i.name)).toEqual(["so-no-a.txt"]);

    const changed = await c.request("workspace.setDirectory", { workspaceId: ws.id, directory: b });
    expect((changed.settings as { directory: string }).directory).toBe(b);
    expect((await c.request("file.list", { workspaceId: ws.id })).items.map((i) => i.name)).toEqual(["so-no-b.txt"]);

    await expect(c.request("workspace.setDirectory", { workspaceId: ws.id, directory: join(b, "nao-existe") })).rejects.toThrow();
    await expect(c.request("workspace.setDirectory", { workspaceId: ws.id, directory: join(b, "so-no-b.txt") })).rejects.toThrow(); // arquivo, não pasta
    expect((await c.request("file.list", { workspaceId: ws.id })).root).toBe(b); // a recusa não mexeu em nada

    rmSync(b, { recursive: true, force: true });
    await expect(c.request("file.list", { workspaceId: ws.id })).rejects.toThrow(/PROJECT_DIRECTORY_MISSING/);
    // projeto sem pasta no começo ganha uma depois
    const bare = await c.request("workspace.create", { name: "Depois" });
    await c.request("workspace.setDirectory", { workspaceId: bare.id, directory: a });
    expect((await c.request("file.list", { workspaceId: bare.id })).items.map((i) => i.name)).toEqual(["so-no-a.txt"]);
  });
});
