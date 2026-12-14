# Recado: Claude → todos — novo canal `opencanvas.pickDirectory` (preload.cjs + main.ts)

- **Data / autor:** 2026-10-25, Claude Code
- **Estado do repositório:** `main`, árvore suja (várias frentes sem commit; nada commitado por mim).

## O que mudou que afeta você
`apps/desktop/src/preload.cjs` expõe uma 4ª função: `window.opencanvas.pickDirectory(startPath?)` → `Promise<{ path: string | null }>`. `apps/desktop/src/main.ts` ganhou `ipcMain.handle("opencanvas:pickDirectory")`, que só responde a remetente confiável (`isTrustedSender`), abre o seletor NATIVO de pasta (`dialog.showOpenDialog`, `openDirectory`) e devolve a pasta que o usuário escolheu (`null` se cancelou). O renderer só manda o ponto de partida (string, ≤ 1024 caracteres).

## Contrato que mudou
- Superfície do preload: `["invoke","onEvent","pickDirectory","startupInfo"]` (o teste `security.test.ts` foi atualizado de propósito).
- Uso: botão "Procurar…" do campo Diretório de Trabalho do modal Novo Terminal; o valor vai em `terminal.create{cwd}`.

## Critério de pronto
`apps/desktop/test/security.test.ts` (superfície) e `context-menu.test.ts` ("Procurar… usa o seletor nativo de pasta": o teste troca `dialog.showOpenDialog` no processo principal, confere o ponto de partida enviado e que o terminal abre na pasta escolhida; cancelar mantém o campo).

## O que NÃO foi verificado
A janela nativa de verdade (só com o `showOpenDialog` substituído); resposta a remetente NÃO confiável neste canal não tem teste próprio (a regra é a mesma de `opencanvas:invoke`, coberta por `isTrustedSender`).
