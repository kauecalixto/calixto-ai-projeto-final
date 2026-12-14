import { describe, expect, it } from "vitest";
import { LANGUAGES, noticeText, type NoticeKind } from "../src/index.ts";

describe("avisos fixos do Calixto nos 8 idiomas", () => {
  it("o português é EXATAMENTE o texto que o Calixto sempre escreveu", () => {
    expect(noticeText("task-done", "pt", { name: "Worker", task: "Corrija o login" })).toBe('[Calixto] "Worker" terminou a tarefa "Corrija o login". Resultado:');
    expect(noticeText("task-stopped", "pt", { name: "Worker", task: "Corrija o login" })).toBe(
      '[Calixto] "Worker" parou sem concluir a tarefa "Corrija o login" (sem resposta nova ou terminal encerrado). Veja: calixto check "Worker"',
    );
  });

  for (const kind of ["task-done", "task-stopped"] as NoticeKind[]) {
    for (const lang of LANGUAGES) {
      it(`${kind} em ${lang}: traz o nome do agente, a tarefa e começa com [Calixto]`, () => {
        const t = noticeText(kind, lang, { name: "Worker", task: "Corrija o login" });
        expect(t.startsWith("[Calixto]")).toBe(true);
        expect(t).toContain('"Worker"');
        expect(t).toContain('"Corrija o login"');
        if (kind === "task-stopped") expect(t).toContain('calixto check "Worker"'); // o comando nunca é traduzido
        expect(t.length).toBeGreaterThan(30);
      });
    }
  }

  it("cada idioma tem texto próprio (nenhum é cópia do inglês por esquecimento)", () => {
    for (const kind of ["task-done", "task-stopped"] as NoticeKind[]) {
      const texts = LANGUAGES.map((l) => noticeText(kind, l, { name: "A", task: "B" }));
      expect(new Set(texts).size).toBe(LANGUAGES.length);
    }
  });
});
