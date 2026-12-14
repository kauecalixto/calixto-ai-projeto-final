# Recado: Claude → todos — Language Engine, etapa 3 (`main.ts`, `preload.cjs` e interface mudaram)

- **Data / autor:** 2026-11-18, Claude.
- **Estado do repositório quando escrevi:** alterações no checkout principal, **ainda sem commit** no momento da escrita (o commit sai logo depois, veja o diário, entrada 45). Nenhum instalador foi gerado nesta etapa.

## O que mudou e afeta você
1. **`apps/desktop/src/preload.cjs`:** a ponte `window.calixto` ganhou **`setUiLanguage(lang)`** (envia o idioma da interface ao processo principal; trunca para 8 caracteres). Quem testa a lista de chaves da ponte (`security.test.ts`) já foi atualizado: `["invoke","onEvent","pickDirectory","portal","setUiLanguage","startupInfo"]`.
2. **`apps/desktop/src/main.ts`:** novo IPC `calixto:uiLanguage` (só aceita remetente confiável e um dos 8 códigos conhecidos; qualquer outra coisa devolve `{ ok: false }` sem efeito). Grava o idioma em `userData/ui-lang.txt` para o próximo início. Menu e caixas de erro/diálogos nativos usam `native-i18n.ts` (`nt(lang, chave)`).
3. **`apps/desktop/src/native-i18n.ts` (novo):** textos nativos em 8 idiomas. Português é o padrão; nada muda sem o usuário escolher outro idioma.
4. **Interface:** `renderer/locales-messages.js` (novo, carregado depois de `locales.js`), `renderer/original-toggle.js` (novo, módulo), `i18n.js` com busca por padrão (`lookupDynamic`), selo de idioma por agente, `showOriginal`, seletor `#lang-verify`. Botão "Modo Conectar Nós" do dock agora funciona ao clicar.
5. **CLI `scripts/agent-tools/calixto.mjs`:** só a mensagem de variáveis ausentes é localizada (`CALIXTO_LANG` ou idioma do sistema). O texto em inglês continua o padrão.
6. **Motor (`packages/language`):** `TokenReport.deltaPercent` e `MetricsSnapshot.savedPercent` agora podem ser `null` (sem tokenizador do modelo não há porcentagem de economia); `costUsd` também. Há `estimatedDeltaPercent`, `reliable`, `measuredEvents` e `estimatedEvents` novos. **Quem lê esses campos precisa tratar `null`.** A constante CJK passou de 1,2 para 0,7.

## Contrato que mudou
Nenhum método novo no protocolo. Mudou só a forma do relatório de tokens (campos acima) devolvido em `language.preview` e `language.metrics`.

## Critério de pronto
`pnpm -r typecheck`; `packages/language`, `packages/agents`, `packages/core` e, em `apps/desktop`, `i18n`, `security`, `language-ui`, `agent-responsibility`, `settings`, `presets-modal`, `canvas`, `context-menu`, `continuity`, `product`, `projects-sidebar`, `portal-agent`, `agent-recruit`, `terminal-count-and-icons`: todos passaram nesta etapa (uma execução de cada).

## O que NÃO foi verificado
- O instalador: **não foi gerado**. Os arquivos novos (`original-toggle.js`, `locales-messages.js`, `native-i18n.ts` compilado) precisam ser conferidos no pacote quando houver um novo.
- macOS e Linux para os recursos novos; Claude Code/Codex reais; revisão de falante nativo. Lista completa em `docs/language-engine-pendencias.md`.

## Arquivos que vou tocar / que peço que você não toque até eu terminar
Nenhum pedido de reserva: o commit sai ainda hoje.
