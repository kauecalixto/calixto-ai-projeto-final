# Recado: animações de encerramento e de comunicação entre agentes (2026-11-19)

**Mudou contrato e processo principal (AGENTS.md, regra 9).**

## Contrato (`packages/protocol/src/schemas.ts`)
- Novo evento `agent.comm` em `eventSchemas`: `{ workspaceId, commId, fromNodeId|null, toNodeId, phase }`, `phase` = `sending | processing | done | pending | failed`.
- O cliente do protocolo DESCARTA evento que não está em `eventSchemas`; por isso o evento precisa existir aqui. (Fato observado: `agent.state` e `task.updated` são tratados na tela mas nunca chegam, porque não estão no contrato; não mexi neles.)
- Emitido por `agent.ask` (`packages/agents/src/handlers.ts`) nos pontos em que as coisas acontecem: `sending` ao começar a entregar, `processing` depois de entregue, `done`/`pending` quando a espera termina, `failed` quando não há terminal, orçamento esgotado ou a entrega falhou. `Services` ganhou `emit?` (opcional; o servidor injeta). Falha ao emitir nunca afeta o pedido.
- Pedido do usuário (chat) sai com `fromNodeId: null`.

## Processo principal (`apps/desktop/src/main.ts`)
- `before-quit`: a parada do daemon começa já e a despedida roda EM PARALELO; o app sai quando as duas terminam (`Promise.all`). Despedida: 1,9 s (0,6 s com movimento reduzido do sistema). Sem janela visível/minimizada: sem despedida.
- Fechar pelo X agora também passa por `before-quit` (`win.on("close")` chama `app.quit()`); sem daemon a janela fecha normalmente.
- Nos testes (`CALIXTO_E2E=1`) não há despedida, salvo `CALIXTO_FAREWELL=1` (usado só por `farewell.test.ts`).
- O evento `app.farewell` vai pelo canal `calixto:event` que já existia: o preload não mudou.

## Tela
- `renderer/comm-fx.js` (fios, partículas, etiquetas), `renderer/farewell.js`, camada `#comm-fx-svg`, CSS no fim de `style.css`, textos nos 8 idiomas.
- Opt-in de teste: `CALIXTO_PACKAGED_DIR` em `test/helpers.ts` roda os testes contra o `Calixto.exe` empacotado.

## Não feito
- A resposta tardia (relatório assíncrono, `reportBackWhenDone`) não gera evento: o fio mostra `pending` (some em 15 s) e nada depois.
- Sem opção própria para desligar a animação: só respeita `prefers-reduced-motion` do sistema.
- Só testado no Windows.

## Abertura (acrescentado depois)
- `main.ts` carrega `index.html?splash=1` (a checagem de URL só olha protocolo e host). Testes de interface (`CALIXTO_E2E=1`) não pedem a abertura, salvo `CALIXTO_SPLASH=1` (`startup.test.ts`).
- `renderer/startup.js` reaproveita a cena da despedida (`farewell.js` com `id: "startup"`): aparece no primeiro quadro, cobre só o carregamento e some quando `body[data-ready]` é marcado, depois de no mínimo 1,2 s de cena (0,25 s com movimento reduzido). Se o app demorar mais, a abertura espera o app.
- A marca da cena agora é a da identidade (C em vidro, nós nas pontas, estrela dourada), a mesma da barra lateral e de `assets/icon.png`.
