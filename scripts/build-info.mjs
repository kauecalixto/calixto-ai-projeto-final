// Identificação clara de cada build: versão do programa, número de arquivo do Windows (a.b.c.d), commit e canal.
// `version` é SÓ a versão do programa (0.1.0): é o que o usuário vê (nome do instalador, Propriedades, "Aplicativos e recursos",
// assistente). O build exato fica em `buildId` e nos campos commit/dirty/channel/commitCount/builtAt do BUILD-INFO.json, para rastreio:
//   buildId de desenvolvimento: 0.1.0-dev.<AAAAMMDD>.<commit>[.dirty]   (dirty = havia alteração sem commit)
//   buildId de lançamento:      CALIXTO_BUILD_CHANNEL=release  →  0.1.0   (o canal "release" é a declaração de versão de lançamento)
// Substituição manual da versão: CALIXTO_BUILD_VERSION=...
import { execFileSync } from "node:child_process";

export const BASE_VERSION = "0.1.0";

function git(root, args) {
  try {
    return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

export function buildInfo(root, env = process.env, now = new Date()) {
  const commit = git(root, ["rev-parse", "--short=9", "HEAD"]) || "nogit";
  const dirty = git(root, ["status", "--porcelain"]) !== "";
  const commitCount = Number(git(root, ["rev-list", "--count", "HEAD"])) || 0;
  const channel = env.CALIXTO_BUILD_CHANNEL === "release" ? "release" : "dev";
  const stamp = now.toISOString().slice(0, 10).replaceAll("-", "");
  const tag = channel === "release" ? "" : `-dev.${stamp}.${commit}${dirty ? ".dirty" : ""}`;
  const version = env.CALIXTO_BUILD_VERSION || BASE_VERSION;
  return {
    name: "Calixto AI",
    version,
    // identificação exata do build (só para rastreio e suporte; não aparece para o usuário)
    buildId: env.CALIXTO_BUILD_VERSION || `${BASE_VERSION}${tag}`,
    baseVersion: BASE_VERSION,
    // o Windows só aceita números em a.b.c.d: o último é a quantidade de commits
    fileVersion: `${BASE_VERSION}.${Math.min(commitCount, 65535)}`,
    channel,
    commit,
    dirty,
    commitCount,
    builtAt: now.toISOString(),
    platform: `${process.platform}-${process.arch}`,
  };
}

if (process.argv[1] && process.argv[1].endsWith("build-info.mjs")) {
  console.log(JSON.stringify(buildInfo(process.cwd()), null, 2));
}
