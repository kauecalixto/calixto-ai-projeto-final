# Recado: presets personalizados (contrato mudou)

- **Data:** 2026-11-18. **Autor:** Claude. **Estado:** alterações no checkout principal, ainda sem commit (o modal de presets, `custom-roles` e a troca `agentd`→`agents` também estavam sem commit, por isso não usei worktree).
- **Fato observado:** o botão "+ Novo Preset Personalizado" não tinha código ligado; o catálogo era só `DEFAULT_PRESETS`; o card "Executável Personalizado" tem `executable: ""` e o botão ficava desabilitado. Importar/Exportar preset também não têm código.
- **Contrato (`packages/protocol/src/schemas.ts`):** novos `preset.create` (`name`, `description?`, `executable`, `args?`) e `preset.delete` (`id`). `preset.list` passa a devolver também os presets do usuário (`isCustom: true`, id `custom-...`); o card genérico continua com id `custom`.
- **Banco:** migração 8, tabela `custom_preset` (sem `env`: nenhum segredo em texto).
- **Núcleo:** `packages/core/src/custom-presets.ts`. **Handlers:** `packages/agents/src/handlers.ts`. **Tela:** formulário em `index.html`, lógica no fim do bloco de presets de `app.js`.
- **Decisão de segurança:** o comando é digitado num terminal, então o executável só aceita `A-Za-z0-9_.:\/-` (sem espaço, sem `..`) e os argumentos recusam `& | ; < > ` $ ( ) ^ %`, aspas e caracteres de controle. Limites: 100 presets, 50 argumentos de até 500 caracteres.
- **Ainda não feito:** Importar/Exportar preset (botões sem ação); editar preset; `env` por preset.