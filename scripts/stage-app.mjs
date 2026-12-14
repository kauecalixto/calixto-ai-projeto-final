// Monta a pasta `resources/app` do aplicativo (pacotes, dependências de produção e TypeScript já transpilado).
// Compartilhado pelos empacotadores de Windows, macOS e Linux: o conteúdo é o mesmo em todos.
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { extname, join } from "node:path";
import { stageFilter } from "./stage-filters.mjs";

export function stageApp({ root: ROOT, resourcesApp: RESOURCES_APP, info = null }) {
  const APP_VERSION = info?.version ?? "0.1.0";
  // 5. Estruturar resources/app
  mkdirSync(RESOURCES_APP, { recursive: true });

  // Copiar pacotes necessários
  console.log("Copying application packages...");
  cpSync(join(ROOT, "apps/desktop"), join(RESOURCES_APP, "apps/desktop"), {
    recursive: true,
    filter: stageFilter(join(ROOT, "apps/desktop")),
  });
  cpSync(join(ROOT, "packages/agents"), join(RESOURCES_APP, "packages/agents"), {
    recursive: true,
    filter: stageFilter(join(ROOT, "packages/agents")),
  });
  cpSync(join(ROOT, "packages/core"), join(RESOURCES_APP, "packages/core"), {
    recursive: true,
    filter: stageFilter(join(ROOT, "packages/core")),
  });
  cpSync(join(ROOT, "packages/protocol"), join(RESOURCES_APP, "packages/protocol"), {
    recursive: true,
    filter: stageFilter(join(ROOT, "packages/protocol")),
  });
  cpSync(join(ROOT, "packages/language"), join(RESOURCES_APP, "packages/language"), {
    recursive: true,
    filter: stageFilter(join(ROOT, "packages/language")),
  });
  cpSync(join(ROOT, "scripts/agent-tools"), join(RESOURCES_APP, "scripts/agent-tools"), {
    recursive: true,
  });

  // Copiar dependências de produção para resources/app/node_modules
  console.log("Copying production dependencies (node-pty, zod)...");
  const destModules = join(RESOURCES_APP, "node_modules");
  mkdirSync(destModules, { recursive: true });

  const nodePtySrc = join(ROOT, "node_modules/.pnpm/node-pty@1.1.0/node_modules/node-pty");
  const ptyFinal = existsSync(nodePtySrc) ? nodePtySrc : join(ROOT, "packages/agents/node_modules/node-pty");
  if (existsSync(ptyFinal)) {
    console.log(`Copying node-pty from ${ptyFinal}...`);
    cpSync(ptyFinal, join(destModules, "node-pty"), { recursive: true, dereference: true, force: true });
  } else {
    console.warn("node-pty not found in expected paths");
  }

  const zodSrc = join(ROOT, "node_modules/.pnpm/zod@4.6.7/node_modules/zod");
  const zodFinal = existsSync(zodSrc) ? zodSrc : join(ROOT, "node_modules/zod");
  if (existsSync(zodFinal)) {
    console.log(`Copying zod from ${zodFinal}...`);
    cpSync(zodFinal, join(destModules, "zod"), { recursive: true, dereference: true, force: true });
  } else {
    console.warn("zod not found in expected paths");
  }

  // 6. Transpilar recursivamente arquivos TypeScript em resources/app para JavaScript nativo
  console.log("Transpiling TypeScript to native ES2022 JavaScript...");

  function transpileDirectory(dir) {
    const entries = readdirSync(dir);
    for (const entry of entries) {
      const fullPath = join(dir, entry);
      const stat = statSync(fullPath);
      if (stat.isDirectory()) {
        if (entry === "node_modules") continue; // não alterar node_modules externos
        transpileDirectory(fullPath);
      } else if (extname(entry) === ".ts" && !entry.endsWith(".d.ts")) {
        let code = readFileSync(fullPath, "utf8");
      
        // Ajustar caminhos de import/export de .ts para .js
        code = code.replace(/from\s+["'](\.[^"']+)\.ts["']/g, 'from "$1.js"');
        code = code.replace(/import\s+["'](\.[^"']+)\.ts["']/g, 'import "$1.js"');
        code = code.replace(/main\.ts/g, "main.js");

        const stripped = stripTypeScriptTypes(code);

        const outPath = fullPath.replace(/\.ts$/, ".js");
        writeFileSync(outPath, stripped, "utf8");
        unlinkSync(fullPath);
      }
    }
  }

  transpileDirectory(RESOURCES_APP);

  // Configurar node_modules/@calixto com os pacotes transpilados
  console.log("Setting up internal @calixto package links...");
  const internalLinks = [
    { name: "@calixto/protocol", pkg: "packages/protocol" },
    { name: "@calixto/core", pkg: "packages/core" },
    { name: "@calixto/language", pkg: "packages/language" },
    { name: "@calixto/agents", pkg: "packages/agents" },
  ];
  mkdirSync(join(destModules, "@calixto"), { recursive: true });
  for (const link of internalLinks) {
    const targetDir = join(destModules, link.name);
    mkdirSync(targetDir, { recursive: true });
    const pkgContent = {
      name: link.name,
      type: "module",
      main: "src/index.js",
      exports: {
        ".": "./src/index.js",
        "./client": "./src/client.js",
        "./schemas": "./src/schemas.js",
      },
    };
    writeFileSync(join(targetDir, "package.json"), JSON.stringify(pkgContent, null, 2), "utf8");
    cpSync(join(RESOURCES_APP, link.pkg, "src"), join(targetDir, "src"), { recursive: true });
  }

  // Root package.json
  const rootPackageJson = {
    name: "calixto-ai",
    version: APP_VERSION,
    main: "apps/desktop/src/main.js",
    type: "module",
  };
  writeFileSync(join(RESOURCES_APP, "package.json"), JSON.stringify(rootPackageJson, null, 2), "utf8");

  // Atualizar apps/desktop/package.json
  const desktopPkg = {
    name: "@calixto/desktop",
    version: APP_VERSION,
    main: "src/main.js",
    type: "module",
  };
  writeFileSync(join(RESOURCES_APP, "apps/desktop/package.json"), JSON.stringify(desktopPkg, null, 2), "utf8");
  // Identificação do build (versão, commit, canal, data): lida por testes e por quem precisar saber o que está instalado
  if (info) writeFileSync(join(RESOURCES_APP, "BUILD-INFO.json"), JSON.stringify(info, null, 2), "utf8");
  // O spawn-helper do node-pty precisa ser executável (sem isso todo terminal falha no macOS com "posix_spawnp failed").
  for (const rel of ["prebuilds/darwin-arm64", "prebuilds/darwin-x64", "build/Release"]) {
    try {
      chmodSync(join(RESOURCES_APP, "node_modules/node-pty", rel, "spawn-helper"), 0o755);
    } catch {}
  }
  // O lançador da CLI para macOS/Linux precisa ser executável (no Windows o chmod não faz nada).
  try {
    chmodSync(join(RESOURCES_APP, "scripts/agent-tools/calixto"), 0o755);
  } catch {}
}
