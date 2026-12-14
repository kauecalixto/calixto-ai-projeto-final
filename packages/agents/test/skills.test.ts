import { afterEach, describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspectSkill, installSkill, removeSkill, skillsStatus } from "../src/skills.ts";

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});
const tmp = (prefix: string) => {
  const d = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(d);
  return d;
};

/** Pasta de skill do usuário (origem): SKILL.md com frontmatter + um arquivo em subpasta. */
function makeSource(name = "Revisao Segura", extra: Record<string, string> = {}): string {
  const src = join(tmp("calixto-skill-src-"), "minha-pasta");
  mkdirSync(join(src, "refs"), { recursive: true });
  writeFileSync(join(src, "SKILL.md"), `---\nname: ${name}\ndescription: "Revisa código com foco em segurança"\n---\n\n# Corpo\n`);
  writeFileSync(join(src, "refs", "checklist.md"), "- sem segredos no código");
  for (const [file, text] of Object.entries(extra)) writeFileSync(join(src, file), text);
  return src;
}

describe("Skills escolhidas pelo usuário (nada vem pronto)", () => {
  it("sem skill nenhuma por padrão: todos os destinos começam vazios", async () => {
    const home = tmp("calixto-home-");
    const status = await skillsStatus({ home });
    expect(status.map((t) => [t.id, t.rootExists, t.skills.length])).toEqual([["claude", false, 0], ["agents", false, 0], ["antigravity", false, 0], ["hermes", false, 0]]);
    expect(existsSync(join(home, ".claude"))).toBe(false); // só consultar não cria nada
  });

  it("inspeciona uma pasta: nome vem do frontmatter (normalizado), descrição, contagem e tamanho", async () => {
    const info = await inspectSkill(makeSource());
    expect(info).toMatchObject({ name: "revisao-segura", description: "Revisa código com foco em segurança", files: 2 });
    expect(info.bytes).toBeGreaterThan(20);
    // sem frontmatter, o nome vem do nome da pasta
    const bare = join(tmp("calixto-skill-src-"), "Minha_Skill 2");
    mkdirSync(bare);
    writeFileSync(join(bare, "SKILL.md"), "só texto");
    expect((await inspectSkill(bare)).name).toBe("minha_skill-2");
  });

  it("recusa pasta sem SKILL.md, pasta inexistente, arquivo no lugar de pasta e skill grande demais", async () => {
    const empty = tmp("calixto-skill-src-");
    await expect(inspectSkill(empty)).rejects.toThrow(/SKILL\.md/);
    await expect(inspectSkill(join(empty, "nao-existe"))).rejects.toThrow(/não existe/);
    writeFileSync(join(empty, "arquivo.txt"), "x");
    await expect(inspectSkill(join(empty, "arquivo.txt"))).rejects.toThrow(/pasta/);
    const big = makeSource("grande", { "enorme.bin": "x".repeat(5 * 1024 * 1024 + 1) });
    await expect(inspectSkill(big)).rejects.toThrow(/grande demais/);
  });

  it("recusa links/junções dentro da skill (uma junção não exige privilégio no Windows)", async () => {
    const src = makeSource("com-link");
    const outside = tmp("calixto-secret-");
    writeFileSync(join(outside, "segredo.txt"), "NAO-COPIAR");
    symlinkSync(outside, join(src, "atalho"), "junction");
    await expect(inspectSkill(src)).rejects.toThrow(/links simbólicos/);
    await expect(installSkill(src, "claude", { home: tmp("calixto-home-") })).rejects.toThrow(/links simbólicos/);
  });

  it("instala uma cópia completa (com subpastas) só no destino escolhido e marca como do Calixto", async () => {
    const home = tmp("calixto-home-");
    const src = makeSource();
    const status = await installSkill(src, "claude", { home });
    expect(status.skills).toEqual([{ name: "revisao-segura", managed: true, source: src }]);
    const dest = join(home, ".claude", "skills", "revisao-segura");
    expect(readFileSync(join(dest, "SKILL.md"), "utf8")).toContain("# Corpo");
    expect(readFileSync(join(dest, "refs", "checklist.md"), "utf8")).toBe("- sem segredos no código");
    expect(existsSync(join(home, ".agents"))).toBe(false); // os outros destinos não foram tocados
  });

  it("reinstalar atualiza a cópia própria; skill de mesmo nome que o usuário já tinha NUNCA é tocada", async () => {
    const home = tmp("calixto-home-");
    const src = makeSource();
    await installSkill(src, "claude", { home });
    writeFileSync(join(src, "SKILL.md"), "---\nname: revisao-segura\n---\nversão 2");
    await installSkill(src, "claude", { home });
    expect(readFileSync(join(home, ".claude", "skills", "revisao-segura", "SKILL.md"), "utf8")).toContain("versão 2");

    // o usuário já tem uma skill com esse nome em outra ferramenta, sem a marca do Calixto
    const mine = join(home, ".agents", "skills", "revisao-segura");
    mkdirSync(mine, { recursive: true });
    writeFileSync(join(mine, "SKILL.md"), "MINHA, NÃO MEXER");
    await expect(installSkill(src, "agents", { home })).rejects.toThrow(/não foi instalada pelo Calixto/);
    expect(readFileSync(join(mine, "SKILL.md"), "utf8")).toBe("MINHA, NÃO MEXER");
    await expect(removeSkill("revisao-segura", "agents", { home })).rejects.toThrow(/não foi instalada pelo Calixto/);
    expect(existsSync(join(mine, "SKILL.md"))).toBe(true);
    const listed = (await skillsStatus({ home })).find((t) => t.id === "agents")!;
    expect(listed.skills).toEqual([{ name: "revisao-segura", managed: false, source: null }]); // aparece, mas como "do usuário"
  });

  it("remove só a skill instalada por nós e deixa as outras da pasta", async () => {
    const home = tmp("calixto-home-");
    const other = join(home, ".claude", "skills", "outra");
    mkdirSync(other, { recursive: true });
    writeFileSync(join(other, "SKILL.md"), "outra do usuário");
    await installSkill(makeSource(), "claude", { home });
    const after = await removeSkill("revisao-segura", "claude", { home });
    expect(after.skills).toEqual([{ name: "outra", managed: false, source: null }]);
    expect(existsSync(join(home, ".claude", "skills", "revisao-segura"))).toBe(false);
    expect(readFileSync(join(other, "SKILL.md"), "utf8")).toBe("outra do usuário");
    await expect(removeSkill("../fora", "claude", { home })).rejects.toThrow(/nome de skill inválido/);
  });
});
