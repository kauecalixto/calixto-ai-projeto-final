import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, join, relative, sep } from "node:path";
import { redactString } from "@calixto/core";
import { resolveSafePath } from "../fs-git.ts";
import { ToolArgumentError, type Tool } from "./types.ts";

/** Teto do que uma única ferramenta devolve ao modelo. */
export const MAX_TOOL_OUTPUT_CHARS = 8_000;
const MAX_LIST_ITEMS = 200;

/** Arquivos que o modelo nunca lê (podem ter segredos); `scan_secrets` continua podendo apontar onde estão. */
const SENSITIVE_NAME =
  /^(\.env(\..*)?|id_(rsa|dsa|ecdsa|ed25519)|.*\.(pem|key|pfx|p12|keystore|jks|kdbx|tfvars)|\.npmrc|\.netrc|\.pypirc|\.htpasswd|\.git-credentials|\.dockercfg|credentials(\.json)?)$/i;
/** Pastas inteiras de credenciais ou de configuração com tokens (ex.: URL remota com token em .git/config). */
const SENSITIVE_DIR = new Set([".git", ".ssh", ".aws", ".gnupg", ".kube", ".docker"]);

function isSensitive(root: string, file: string): boolean {
  if (SENSITIVE_NAME.test(basename(file))) return true;
  let realRoot = root;
  try {
    realRoot = realpathSync(root);
  } catch {
    // raiz inexistente: confine() já teria recusado
  }
  return relative(realRoot, file).split(/[\\/]/).some((part) => SENSITIVE_DIR.has(part.toLowerCase()));
}

function objectArgs(raw: unknown): Record<string, unknown> {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new ToolArgumentError("os argumentos precisam ser um objeto");
  return raw as Record<string, unknown>;
}

function pathArg(raw: unknown, required: boolean): string {
  const o = objectArgs(raw);
  const extra = Object.keys(o).filter((k) => k !== "path");
  if (extra.length) throw new ToolArgumentError(`argumento desconhecido: ${extra[0]}`);
  const v = o.path;
  if (v === undefined) {
    if (required) throw new ToolArgumentError("faltou o argumento 'path'");
    return "";
  }
  if (typeof v !== "string") throw new ToolArgumentError("'path' precisa ser texto");
  if (v.length > 260) throw new ToolArgumentError("'path' longo demais (máximo 260)");
  if (v.includes("\0")) throw new ToolArgumentError("'path' inválido");
  return v;
}

/** Resolve dentro da raiz e segue links simbólicos: um atalho para fora do workspace é negado. */
function confine(root: string, rel: string): string {
  const full = resolveSafePath(root, rel);
  if (!existsSync(full)) throw new ToolArgumentError(`não existe: ${rel || "."}`);
  const realRoot = realpathSync(root);
  const realFull = realpathSync(full);
  if (realFull !== realRoot && !realFull.startsWith(realRoot + sep)) {
    throw new ToolArgumentError("caminho fora do workspace");
  }
  return realFull;
}

function clip(text: string): string {
  return text.length > MAX_TOOL_OUTPUT_CHARS ? `${text.slice(0, MAX_TOOL_OUTPUT_CHARS)}\n[... cortado em ${MAX_TOOL_OUTPUT_CHARS} caracteres]` : text;
}

const PATH_SCHEMA = (desc: string) => ({
  type: "object",
  properties: { path: { type: "string", description: desc } },
  additionalProperties: false,
});

/** Ferramentas SOMENTE LEITURA, confinadas à raiz do workspace. É esta restrição que contém um modelo sequestrado. */
export function createWorkspaceTools(root: string): Tool<string>[] {
  const listFilesTool: Tool<string> = {
    spec: {
      name: "list_files",
      description: "Lista arquivos e pastas de um diretório do workspace (caminho relativo; vazio = raiz).",
      parameters: PATH_SCHEMA("Diretório relativo à raiz do workspace"),
    },
    parse: (raw) => pathArg(raw, false),
    run: (rel) => {
      const dir = confine(root, rel);
      if (!statSync(dir).isDirectory()) throw new ToolArgumentError("não é um diretório");
      const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
      const lines = entries.slice(0, MAX_LIST_ITEMS).map((e) => `${e.isDirectory() ? "[dir] " : "[arq] "}${relative(root, join(dir, e.name)).replace(/\\/g, "/")}`);
      if (entries.length > MAX_LIST_ITEMS) lines.push(`[... mais ${entries.length - MAX_LIST_ITEMS} itens]`);
      return lines.length ? lines.join("\n") : "(diretório vazio)";
    },
  };

  const readFileTool: Tool<string> = {
    spec: {
      name: "read_file",
      description: "Lê um arquivo de texto do workspace (até 8 mil caracteres). Segredos aparecem mascarados; arquivos de credenciais (.env, chaves) não são lidos.",
      parameters: PATH_SCHEMA("Arquivo relativo à raiz do workspace"),
    },
    parse: (raw) => pathArg(raw, true),
    run: (rel) => {
      const file = confine(root, rel);
      if (isSensitive(root, file)) throw new ToolArgumentError("arquivo de credenciais: leitura negada (use scan_secrets)");
      const st = statSync(file);
      if (st.isDirectory()) throw new ToolArgumentError("é um diretório; use list_files");
      if (st.size > 1_000_000) throw new ToolArgumentError("arquivo grande demais (máximo 1 MB)");
      return clip(redactString(readFileSync(file, "utf8")));
    },
  };

  const scanSecretsTool: Tool<string> = {
    spec: {
      name: "scan_secrets",
      description: "Diz em quais linhas de um arquivo há chaves de API ou tokens. Devolve só números de linha, nunca o segredo.",
      parameters: PATH_SCHEMA("Arquivo relativo à raiz do workspace"),
    },
    parse: (raw) => pathArg(raw, true),
    run: (rel) => {
      const file = confine(root, rel);
      const st = statSync(file);
      if (st.isDirectory()) throw new ToolArgumentError("é um diretório; use list_files");
      if (st.size > 1_000_000) throw new ToolArgumentError("arquivo grande demais (máximo 1 MB)");
      const lines = readFileSync(file, "utf8").split(/\r?\n/);
      const hits: number[] = [];
      lines.forEach((line, i) => {
        if (redactString(line) !== line) hits.push(i + 1);
      });
      return hits.length ? `segredos nas linhas: ${hits.slice(0, 100).join(", ")}` : "nenhum segredo encontrado";
    },
  };

  return [listFilesTool, readFileTool, scanSecretsTool];
}
