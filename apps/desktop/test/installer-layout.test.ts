import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { _electron as electron, type ElectronApplication, type Page } from "playwright-core";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { APP_DIR, ELECTRON_PATH } from "./helpers.js";

/**
 * Layout do assistente em TODAS as resoluções e escalas do Windows que o produto suporta: nenhuma etapa pode ter conteúdo ou botões
 * cortados. O Windows reporta a área de trabalho em pixels lógicos (resolução / escala, menos a barra de tarefas), e o assistente
 * dimensiona a janela por ela; aqui a área é imposta por CALIXTO_SETUP_WORKAREA e a escala real por --force-device-scale-factor.
 * Capturas: CALIXTO_DEMO_SHOTS=<pasta>.
 */
const WIN = process.platform === "win32";
const shotDir = process.env["CALIXTO_DEMO_SHOTS"] ?? "";
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const TASKBAR = 48; // altura típica da barra de tarefas, em pixels físicos

const RESOLUTIONS: Array<[number, number]> = [[1280, 720], [1366, 768], [1920, 1080]];
const SCALES = [1, 1.25, 1.5];

let work = "";
let app: ElectronApplication | null = null;
beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), "calixto-lay-"));
});
afterAll(() => rmSync(work, { recursive: true, force: true, maxRetries: 30, retryDelay: 300 }));
afterEach(async () => {
  if (app) await app.close().catch(() => undefined);
  app = null;
});

function makePayload(dir: string) {
  const files: Array<{ path: string; size: number; sha256: string }> = [];
  const put = (rel: string, data: Buffer) => {
    const full = join(dir, ...rel.split("/"));
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, data);
    files.push({ path: rel, size: data.length, sha256: sha(data) });
  };
  put("Calixto.exe", randomBytes(200_000));
  put("resources/app/BUILD-INFO.json", Buffer.from(JSON.stringify({ version: "7.7.7-test" })));
  put("resources/app/blob.bin", randomBytes(3_000_000));
  writeFileSync(join(dir, "manifest.json"), JSON.stringify({ version: "7.7.7-test", totalBytes: files.reduce((n, f) => n + f.size, 0), files }));
}

async function open(tag: string, res: [number, number], scale: number, lang = "pt"): Promise<{ page: Page; dip: { w: number; h: number } }> {
  const base = join(work, tag);
  mkdirSync(base, { recursive: true });
  const payload = join(base, "payload");
  makePayload(payload);
  const dip = { w: Math.floor(res[0] / scale), h: Math.floor((res[1] - TASKBAR) / scale) };
  app = await electron.launch({
    executablePath: ELECTRON_PATH,
    args: [APP_DIR, "--installer", "--payload", payload, `--force-device-scale-factor=${scale}`],
    env: {
      ...(process.env as Record<string, string>), CALIXTO_INSTALL_DIR: join(base, "Programs", "Calixto AI"), CALIXTO_SHORTCUT_DIR: join(base, "sc"),
      CALIXTO_REG_SUBKEY: `CalixtoAI-Test-${Date.now()}`, CALIXTO_SETUP_LOG: join(base, "w.log"), CALIXTO_NO_LAUNCH: "1",
      CALIXTO_SETUP_WORKAREA: `${dip.w}x${dip.h}`, CALIXTO_SETUP_UICULTURE: lang,
    },
    timeout: 60_000,
  });
  const page = await app.firstWindow();
  await page.waitForSelector("body[data-ready=true]", { state: "attached", timeout: 30_000 });
  return { page, dip };
}

/** Mede a página atual: nada cortado, rodapé inteiro à vista, e só a área de conteúdo rola. */
async function audit(page: Page, label: string) {
  return page.evaluate((lbl) => {
    const vw = innerWidth, vh = innerHeight;
    const issues: string[] = [];
    const R = (el: Element) => el.getBoundingClientRect();
    const inside = (r: DOMRect, box = { l: 0, t: 0, r: vw, b: vh }) => r.left >= box.l - 0.5 && r.top >= box.t - 0.5 && r.right <= box.r + 0.5 && r.bottom <= box.b + 0.5;
    // 1) a página (documento) nunca rola: só a área de conteúdo
    const doc = document.scrollingElement!;
    if (doc.scrollHeight > vh + 1 || doc.scrollWidth > vw + 1) issues.push(`documento rola (${doc.scrollWidth}x${doc.scrollHeight} em ${vw}x${vh})`);
    // 2) rodapé e botões inteiros dentro da janela, e não cobertos por outro elemento
    const actions = document.querySelector(".actions")!;
    if (!inside(R(actions))) issues.push(`rodapé fora da janela: ${JSON.stringify(R(actions))}`);
    for (const b of document.querySelectorAll(".actions .btn, .tb-btn")) {
      if (b.hasAttribute("hidden") || (b as HTMLElement).hidden || R(b).width === 0) continue;
      const r = R(b);
      if (!inside(r)) issues.push(`botão cortado: ${b.id || b.textContent}`);
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (top !== b && !b.contains(top)) issues.push(`botão coberto: ${b.id || b.textContent}`);
      if ((b as HTMLElement).scrollWidth > (b as HTMLElement).clientWidth + 1) issues.push(`texto do botão cortado: ${b.textContent}`);
    }
    // 3) a página visível: tudo alcançável (visível ou por rolagem da própria área), e nada cortado na horizontal
    const page = document.querySelector(".page:not([hidden])") as HTMLElement;
    const pr = R(page);
    page.scrollTop = 0;
    const hz = page.scrollWidth > page.clientWidth + 1;
    if (hz) issues.push(`rolagem horizontal na página (${page.scrollWidth} > ${page.clientWidth})`);
    const reach = Array.from(page.querySelectorAll("button, input, label, h1, .lead, .card, .terms-box, .status, .meter, .switch, .errorbox, .pct, .wire, .callout")).filter((e) => R(e).width > 0 && !(e.closest("[hidden]")));
    for (const el of reach) {
      (el as HTMLElement).scrollIntoView({ block: "nearest" });
      const r = R(el);
      if (r.top < pr.top - 1 || r.bottom > pr.bottom + 1) {
        // cabe na área? então é corte de verdade (maior que a área só rola, mas precisa ser alcançável: comparamos com a rolagem máxima)
        if (r.height <= pr.height) issues.push(`elemento fora da área de conteúdo após rolar: ${el.className || el.tagName} "${(el.textContent ?? "").slice(0, 30)}"`);
      }
      if (r.right > pr.right + 1 || r.left < pr.left - 1) issues.push(`elemento cortado na horizontal: ${el.className || el.tagName}`);
    }
    page.scrollTop = 0;
    // 4) o checkbox de aceite e o rodapé continuam à vista mesmo com a área rolada ao fim
    const accept = document.querySelector("label:has(#accept)") as HTMLElement | null;
    if (accept && !accept.closest("[hidden]")) {
      page.scrollTop = page.scrollHeight;
      if (!inside(R(accept), { l: 0, t: pr.top, r: vw, b: vh })) issues.push("checkbox de aceite fora da vista");
      page.scrollTop = 0;
      if (!inside(R(accept), { l: 0, t: pr.top, r: vw, b: vh })) issues.push("checkbox de aceite fora da vista (topo)");
    }
    // 5) trilha lateral: nós e fios alinhados (centro x igual), rótulo na mesma linha do nó, sem corte
    const rail = document.querySelector(".rail")!;
    const rr = R(rail);
    const lis = Array.from(document.querySelectorAll("#steps li"));
    const cx = lis.map((li) => { const n = R(li.querySelector(".node")!); return n.left + n.width / 2; });
    if (Math.max(...cx) - Math.min(...cx) > 0.6) issues.push(`nós desalinhados: ${cx.map((v) => v.toFixed(1)).join(",")}`);
    for (const li of lis) {
      const n = R(li.querySelector(".node")!);
      const l = R(li.querySelector(".label")!);
      if (Math.abs(n.top + n.height / 2 - (l.top + l.height / 2)) > 1.5) issues.push(`rótulo fora da linha do nó: ${li.getAttribute("data-step")}`);
      if (!inside(R(li), { l: rr.left, t: rr.top, r: rr.right, b: rr.bottom })) issues.push(`etapa cortada na trilha: ${li.getAttribute("data-step")}`);
      const lab = li.querySelector(".label") as HTMLElement;
      if (lab.scrollWidth > lab.clientWidth + 1) issues.push(`rótulo da etapa cortado: ${lab.textContent}`);
    }
    const wires = lis.slice(0, -1).map((li) => { const cs = getComputedStyle(li, "::before"); return { left: parseFloat(cs.left), w: parseFloat(cs.width) }; });
    const nodeCenterInLi = lis.map((li) => { const n = R(li.querySelector(".node")!); return n.left + n.width / 2 - R(li).left; });
    wires.forEach((w, i) => { if (Math.abs(w.left + w.w / 2 - nodeCenterInLi[i]!) > 0.6) issues.push(`fio fora do centro do nó ${i}`); });
    return { label: lbl, vw, vh, issues, scrolls: page.scrollHeight > page.clientHeight + 1 };
  }, label);
}

async function walk(page: Page, tag: string): Promise<string[]> {
  const out: string[] = [];
  const shot = async (n: string) => { if (shotDir) { mkdirSync(shotDir, { recursive: true }); await page.screenshot({ path: join(shotDir, `layout-${tag}-${n}.png`) }).catch(() => undefined); } };
  const check = async (n: string) => {
    await page.waitForTimeout(350); // fim da animação de entrada
    const r = await audit(page, n);
    out.push(...r.issues.map((i) => `[${tag}/${n} ${r.vw}x${r.vh}] ${i}`));
    await shot(n);
  };
  await check("1-boas-vindas");
  await page.click("#next");
  await check("2-termos");
  await page.locator("label:has(#accept)").scrollIntoViewIfNeeded();
  await page.locator("label:has(#accept)").click();
  await page.click("#next");
  await page.waitForSelector("#dir-status.ok", { timeout: 10_000 });
  await check("3-local");
  await page.click("#next");
  await check("4-opcoes");
  return out;
}

describe.skipIf(!WIN)("layout do assistente: nenhuma etapa com conteúdo ou botões cortados", () => {
  for (const res of RESOLUTIONS) {
    for (const scale of SCALES) {
      it(`${res[0]}x${res[1]} a ${Math.round(scale * 100)}%`, { timeout: 120_000 }, async () => {
        const tag = `${res[0]}x${res[1]}-${Math.round(scale * 100)}`;
        const { page, dip } = await open(tag, res, scale);
        // a janela cabe na área de trabalho (em pixels lógicos), com a margem que o assistente reserva
        const win = await app!.evaluate(({ BrowserWindow }) => { const b = BrowserWindow.getAllWindows()[0]!.getBounds(); return { w: b.width, h: b.height }; });
        expect(win.w, "largura da janela").toBeLessThanOrEqual(dip.w);
        expect(win.h, "altura da janela").toBeLessThanOrEqual(dip.h);
        const issues = await walk(page, tag);
        expect(issues, issues.join("\n")).toEqual([]);
      });
    }
  }
});

describe.skipIf(!WIN)("layout no menor tamanho suportado, em cada idioma, em TODAS as etapas", () => {
  const SMALL: [number, number] = [1280, 720]; // a 150%: janela de ~837 x 432 pixels lógicos
  type Cat = Record<string, string | string[]>;
  const load = async (code: string): Promise<Cat> => ((await import(pathToFileURL(join(APP_DIR, "renderer", "installer", "locales", `${code}.js`)).href)) as { default: Cat }).default;
  /** Mostra a etapa de instalação em andamento (na real ela dura milissegundos): o layout é o mesmo. */
  const forceInstallPage = (page: Page) =>
    page.evaluate(() => {
      for (const p of document.querySelectorAll(".page")) (p as HTMLElement).hidden = (p as HTMLElement).dataset["page"] !== "install";
      document.body.dataset["page"] = "install";
      document.getElementById("errorbox")!.hidden = true;
      (document.getElementById("wire-fill") as HTMLElement).style.width = "62%";
      (document.getElementById("wire-star") as HTMLElement).style.left = "62%";
      document.getElementById("pct")!.textContent = "62%";
      document.getElementById("inst-stage")!.textContent = "x ".repeat(18);
      document.getElementById("inst-tip")!.textContent = "x ".repeat(40);
    });
  const shotNamed = async (page: Page, name: string) => {
    if (!shotDir) return;
    mkdirSync(shotDir, { recursive: true });
    await page.screenshot({ path: join(shotDir, `layout-${name}.png`) }).catch(() => undefined);
  };
  const toDone = async (page: Page) => {
    await page.click("#next");
    await page.locator("label:has(#accept)").click();
    await page.click("#next");
    await page.waitForSelector("#dir-status.ok");
    await page.click("#next");
    await page.click("#next");
  };

  for (const lang of ["pt", "de", "ja", "zh"]) {
    it(`${lang}: boas-vindas, termos, local, opções, instalação e conclusão sem corte (1280x720 a 150%)`, { timeout: 180_000 }, async () => {
      const t = await load(lang);
      const { page } = await open(`small-${lang}`, SMALL, 1.5, lang);
      // o idioma do WINDOWS (simulado) foi o escolhido pelo assistente de verdade
      expect(await page.locator("h1").first().textContent()).toBe(t["welcomeTitle"]);
      expect(await page.evaluate(() => document.documentElement.lang)).toBe(t["htmlLang"]);
      expect(await page.title()).toBe(t["windowTitle"]);
      const issues = await walk(page, `small-${lang}`);
      await forceInstallPage(page);
      await page.waitForTimeout(350);
      const inst = await audit(page, "5-instalacao");
      issues.push(...inst.issues.map((i) => `[small-${lang}/5-instalacao] ${i}`));
      await shotNamed(page, `small-${lang}-5-instalacao`);
      await page.reload(); // volta ao começo para instalar de verdade
      await page.waitForSelector("body[data-ready=true]", { state: "attached" });
      await toDone(page);
      await page.waitForSelector('.page[data-page="done"]:not([hidden])', { timeout: 60_000 });
      await page.waitForTimeout(500);
      const done = await audit(page, "6-conclusao");
      issues.push(...done.issues.map((i) => `[small-${lang}/6-conclusao] ${i}`));
      await shotNamed(page, `small-${lang}-6-conclusao`);
      expect(issues, issues.join("\n")).toEqual([]);
    });
  }

  it("de: a tela de erro (arquivo adulterado) cabe inteira, com todos os botões", { timeout: 120_000 }, async () => {
    const { page } = await open("small-erro", SMALL, 1.5, "de");
    writeFileSync(join(work, "small-erro", "payload", "resources", "app", "blob.bin"), randomBytes(3_000_000)); // adulterado depois do manifesto
    await toDone(page);
    await page.waitForSelector("#errorbox:not([hidden])", { timeout: 60_000 });
    await page.waitForTimeout(400);
    const r = await audit(page, "erro");
    await shotNamed(page, "small-de-erro");
    expect(r.issues, r.issues.join("\n")).toEqual([]);
  });
});
