// Quais arquivos entram no pacote (copiados por scripts/stage-app.mjs). Fica num módulo próprio para um teste poder provar
// que tudo que o aplicativo carrega em execução (scripts do index.html, imports do renderer, fontes do daemon) passa.
//
// A versão anterior usava `!src.includes("test")` no caminho INTEIRO: um arquivo com "test" no nome, ou o repositório
// clonado numa pasta com "test" no caminho, sumia do pacote sem aviso. Agora só contam os SEGMENTOS de pasta relativos à raiz
// do pacote que está sendo copiado, e arquivos `*.test.*`.
import { relative, sep } from "node:path";

const DROP_DIRS = new Set(["node_modules", ".vitest", "test", "tests"]);

/** Cria o filtro de `cpSync` para a pasta `root`. */
export function stageFilter(root) {
  return (src) => {
    const segs = relative(root, src).split(sep);
    if (segs.some((s) => DROP_DIRS.has(s))) return false;
    const name = segs[segs.length - 1] ?? "";
    if (/\.test\.[cm]?[jt]s$/.test(name)) return false;
    if (/^vitest\.config\.[cm]?[jt]s$/.test(name)) return false;
    return true;
  };
}
