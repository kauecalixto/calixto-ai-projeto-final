import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// o módulo é ES do renderer (sem tipos): importa por caminho dinâmico
type Fmt = {
  formatNumber(tag: string, n: unknown, opts?: object): string;
  formatBytes(tag: string, n: unknown): string;
  formatDateTime(tag: string, ts: unknown, tz?: string): string;
  formatDate(tag: string, ts: unknown, tz?: string): string;
  formatTime(tag: string, ts: unknown, tz?: string): string;
  formatRelative(tag: string, ts: unknown, now?: number): string;
};
const load = async (): Promise<Fmt> => (await import(pathToFileURL(resolve(import.meta.dirname, "../renderer/format.js")).href)) as Fmt;
const TS = Date.parse("2026-11-18T14:05:00Z");

describe("formatos regionais (Intl)", () => {
  it("números seguem a região", async () => {
    const f = await load();
    expect(f.formatNumber("pt-BR", 1234.5)).toBe("1.234,5");
    expect(f.formatNumber("en-US", 1234.5)).toBe("1,234.5");
    expect(f.formatNumber("de-DE", 1234.5)).toBe("1.234,5");
    expect(f.formatNumber("fr-FR", 1234.5).replace(/[  ]/g, " ")).toBe("1 234,5");
    expect(f.formatNumber("ja-JP", 1234.5)).toBe("1,234.5");
  });

  it("tamanho de arquivo: unidade fixa, número regional", async () => {
    const f = await load();
    expect(f.formatBytes("pt-BR", 512)).toBe("512 B");
    expect(f.formatBytes("pt-BR", 1536000)).toBe("1,5 MB");
    expect(f.formatBytes("en-US", 1536000)).toBe("1.5 MB");
    expect(f.formatBytes("de-DE", 2048)).toBe("2 kB");
  });

  it("data e hora: ordem dia/mês/ano e 12h/24h vêm da região", async () => {
    const f = await load();
    expect(f.formatDateTime("pt-BR", TS, "UTC")).toMatch(/^18\/11\/2026.*14:05$/);
    expect(f.formatDateTime("en-US", TS, "UTC")).toMatch(/^11\/18\/26.*2:05\s?PM$/);
    expect(f.formatDateTime("de-DE", TS, "UTC")).toMatch(/^18\.11\.26.*14:05$/);
    expect(f.formatDateTime("ja-JP", TS, "UTC")).toBe("2026/11/18 14:05");
    expect(f.formatDate("zh-CN", TS, "UTC")).toBe("2026年11月18日");
    expect(f.formatTime("fr-FR", TS, "UTC")).toBe("14:05");
    // o dia muda conforme o fuso (a data não é o texto UTC cru)
    expect(f.formatDate("en-US", Date.parse("2026-11-18T23:30:00Z"), "Asia/Tokyo")).toBe("Nov 19, 2026");
  });

  it("tempo relativo: texto e plural do idioma, 30 s ainda é 'agora'", async () => {
    const f = await load();
    expect(f.formatRelative("pt-BR", TS, TS + 5 * 60_000)).toMatch(/^há 5 min/);
    expect(f.formatRelative("en-US", TS, TS + 5 * 60_000)).toMatch(/5 min.* ago$/);
    expect(f.formatRelative("ja-JP", TS, TS + 5 * 60_000)).toMatch(/5\s?分前$/);
    expect(f.formatRelative("zh-CN", TS, TS + 3 * 3_600_000)).toBe("3小时前");
    expect(f.formatRelative("de-DE", TS, TS + 3 * 86_400_000)).toMatch(/^vor 3 T/);
    expect(f.formatRelative("en-US", TS, TS + 30_000)).toBe("now");
    expect(f.formatRelative("pt-BR", TS, TS - 60_000)).not.toMatch(/-/); // relógio adiantado: nunca negativo
  });

  it("entrada inválida nunca lança e nunca vira 1970", async () => {
    const f = await load();
    for (const bad of [null, undefined, "", "lixo", NaN, true]) {
      expect(f.formatDateTime("pt-BR", bad)).toBe("");
      expect(f.formatRelative("pt-BR", bad)).toBe("");
    }
    expect(f.formatBytes("pt-BR", -1)).toBe("");
    expect(f.formatNumber("pt-BR", "x")).toBe("x");
    expect(f.formatNumber("@@inválido", 5)).toBe("5"); // região inválida cai no padrão
  });
});
