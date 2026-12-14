# Recado: Calixto Language Engine (contrato e empacotamento mudaram)

- **Data:** 2026-11-18. **Autor:** Claude. **Estado:** alterações no checkout principal, ainda sem commit (o modal de presets, `custom-roles` e a troca `agentd`→`agents` também estavam sem commit, por isso não usei worktree).
- **Novo pacote:** `packages/language` (`@calixto/language`). `packages/agents` passou a depender dele. **`scripts/stage-app.mjs` foi alterado** para copiar o pacote e criar o link `@calixto/language`: sem isso o app empacotado não abre.
- **Contrato (`packages/protocol/src/schemas.ts`):** `language.settings.get`, `language.settings.set`, `language.metrics`, `language.preview`; `agent.ask` ganhou o campo opcional `language` no resultado (só existe quando o motor mexeu no pedido ou na resposta).
- **Banco:** migração 9, tabela `language_settings` (uma linha).
- **Daemon:** `packages/agents/src/language-service.ts` (um serviço por `Context`); integração em `agent.ask` (`handlers.ts`): traduz/otimiza só o que vai ao terminal e a resposta que volta; o pedido original continua sendo o que a tarefa registra.
- **Interface:** `renderer/locales.js` (catálogo), `renderer/i18n.js` (motor), aba "Idioma" nas Configurações, `window.CalixtoI18n.init()` no topo do `app.js`. A aba nova mudou a lista de abas esperada em `settings.test.ts`.
- **Desligado por padrão.** Sem configuração, nada muda no comportamento.
- **Não cobre:** `task send --async`, o aviso de relatório do agente, o que o usuário digita direto no terminal do agente, e as mensagens montadas em JavaScript (ainda em português).