# Recado: Claude → todos — portal para pesquisa/QA, responsabilidades pela CLI, estado real dos agentes, muitos terminais

- **Data / autor:** 2026-10-28, Claude (sessão do Kauê).
- **Estado do repositório quando escrevi:** `main`, árvore com muitas mudanças não commitadas das sessões anteriores (nada commitado nesta).

## O que preciso de você (ou o que acabei de mudar que afeta você)
Mudei o contrato do protocolo (portal, terminal) e a CLI `opencanvas`. Quem mexer em `schemas.ts`, `portal-bridge.ts`, `apps/desktop/src/{portal,main}.ts` ou na CLI deve ler abaixo.

## Contexto mínimo (fato observado)
1. **A IA não conseguia abrir portal:** `opencanvas portal create` mandava `node.add` com `kind: "portal"`, que NÃO existe em `NODE_KINDS`; o app só reconhece portal como `kind: "file"` + `payload.type: "portal"`. `portal list` filtrava pelo mesmo tipo inexistente e sempre dizia "Nenhum portal". Faltava ler o texto da página (só havia árvore de acessibilidade, sem seletores e limitada a 400 nós), teclas, espera, rolagem, console/erros de rede e screenshot.
2. **IA não atribuía responsabilidade:** `role assign` só aceitava os papéis do enum fixo (`AGENT_ROLES`); qualquer texto virava `engineer` por heurística, e só enxergava "agentes" (terminal comum dava "não encontrado").
3. **Estado dos agentes não era confiável:** a CLI imprimia `agent.state` do banco, que nunca muda sozinho (ficava `created`). Os agentes desconfiavam uns dos outros e refaziam trabalho.
4. **Travava com muitos terminais:** teto de 8 por projeto / 16 no total (a 9ª criação falhava só com um código na barra de status) e, abaixo do teto, `flushMirrors` consumia ~70% da thread da interface (24 terminais: 8,7 s bloqueados em 8 s, 6 fps).

## Contrato que mudou
- `portal.action`: `action` agora é `click | fill | cancel | press | scroll | wait | eval`; params novos opcionais `text`, `key`, `timeoutMs`, `expression`; resultado ganha `data?`. `click` aceita `text` no lugar de `selector`.
- **Novo** `portal.read` `{ workspaceId, nodeId, what: text|elements|links|screenshot|console, selector?, fullPage?, clear? }` → `{ nodeId, what, url, data }`. Screenshot é gravado em `%TEMP%\opencanvas-portal-shots` (máx. 20) e o `data` traz o caminho (não passa pelo limite de 1 MB da linha do daemon).
- Evento `portal.request`: `op` ampliado (`press, scroll, wait, eval, text, elements, links, screenshot, console`) e campos `text, key, timeoutMs, expression, fullPage, clear`.
- `terminalSchema` ganha `lastOutputAt?` (ISO): quando o programa escreveu por último.
- `PtyManager`: padrão `maxSessions` 16 → 48 e `maxPerWorkspace` 8 → 32.
- `apps/desktop/src/portal.ts`: observação de console/exceções/rede por portal (anel de 200), operações novas, e o tamanho de layout do navegador nunca fica 0×0 quando o card está escondido (antes a página não renderizava para o agente).
- `apps/desktop/src/main.ts`: `answerPortalRequest` trata as operações novas. Sem mudança em `preload.cjs`.
- CLI: `portal create|text|links|elements|click --text|fill|press|scroll|wait|eval|console|screenshot`; `role assign <terminal> <responsabilidade> [--prompt] [--save] [--no-notify]`, `role create`, `recruit --role <texto livre> --prompt`; `agent check|list` e `list` mostram o estado real (`trabalhando` / `ocioso há X` / `encerrado`).
- Renderer: espelho de texto por orçamento (terminal em foco a 250 ms, os outros 3 por ciclo com cauda de 6 mil), orçamento de 12 contextos WebGL (o Chromium segura ~16 e derruba os mais antigos), terminais por DOM sem foco recebem saída a cada 400 ms quando passam do orçamento, e aviso claro ao atingir o teto de terminais.

## Critério de pronto
`terminal-many.test.ts` (24 terminais: bloqueio < 2 s, clique < 3 s, > 20 fps; aviso do teto; texto de todos continua chegando), `portal-agent.test.ts` (CLI real dentro do terminal do app, página local), `responsibility-cli.test.ts` (daemon). Todos com mutação confirmada (remover a defesa derruba o teste).

## O que NÃO foi verificado
- Carga com 32+ terminais em máquina diferente; com WebGL ligado medi 16/24/32 (24: 0 ms bloqueados e clique em 0,55 s com saída de 10 linhas/s por terminal; a 20 linhas/s o clique ainda passou de 2 s por saturação de CPU dos próprios PowerShell).
- Que a IA de verdade (Claude/agy) use os comandos novos: só testei a CLI real contra o app real, não uma conversa com modelo.
- `portal eval` roda JavaScript na página do portal (isolada, sem preload); não revisei abuso por página maliciosa além do isolamento já existente.
- O instalado do usuário NÃO foi atualizado (ele estava com o app aberto): falta `pnpm package:win` + instalador quando ele autorizar.

## Arquivos que vou tocar / que peço que você não toque até eu terminar
Nenhum pendente.
