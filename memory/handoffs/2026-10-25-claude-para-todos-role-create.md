# Recado: Claude → todos — contrato novo `role.create` / `role.delete` (responsabilidades do usuário)

- **Data / autor:** 2026-10-25, Claude Code
- **Estado do repositório quando escrevi:** branch `main`, árvore suja (trabalho de várias frentes ainda não commitado), nada commitado por mim.

## O que mudei que afeta você
O usuário agora cria as próprias "responsabilidades" (papéis) no modal Novo Terminal, como no produto de referência, e elas são guardadas no banco.

## Contrato que mudou
- `packages/protocol/src/schemas.ts`: métodos novos `role.create` `{name, description?, systemPrompt?}` → `{id, name, description, systemPrompt}` e `role.delete` `{id}` → `{}`. `role.list` ganhou o campo opcional `custom: true` nos itens criados pelo usuário (vêm ANTES dos papéis fixos).
- `packages/core/src/migrations.ts`: **migração 6** `custom_role` (id `custom-…`, name, description, system_prompt, datas). Bancos antigos migram sozinhos.
- `packages/core/src/custom-roles.ts` (novo), `packages/agents/src/handlers.ts` (`role.list` mescla os papéis do usuário).
- Decisão de projeto: o enum `AGENT_ROLES` NÃO mudou. Uma responsabilidade do usuário vira agente com `role: "assistant"` + `systemPrompt` dela; o nome fica em `payload.roleName` do nó.

## Critério de pronto
`pnpm -r typecheck`; `core/test/custom-roles.test.ts` (3 testes); `apps/desktop/test/new-terminal-modal.test.ts` (cria pelo modal e confere `role.list`).

## O que NÃO foi verificado
Mutação (apagar a migração 6 ou o `ORDER BY`) para ver os testes quebrarem; `role.delete` pela interface (botão ×) sem teste E2E; o `OpenCanvas.exe` empacotado não foi reconstruído.

## Adendo — contrato `partitura.*` (mesmo dia)
- `packages/core/src/migrations.ts`: **migração 7** `partitura` (id, name, data_json, datas). `packages/core/src/partituras.ts` (novo). Valida: nome não vazio, ≥1 elemento, conexões só entre índices existentes e sem laço, JSON ≤ 512 KiB.
- `packages/protocol/src/schemas.ts`: `partitura.create {name,data}`, `partitura.list`, `partitura.update {id,name?,data?}`, `partitura.delete {id}`. `data = {nodes:[{kind,x,y,w,h,payload}], connections:[{from,to,kind,directed}]}` com `from/to` = ÍNDICES em `nodes` (ids mudam a cada restauração). Globais ao usuário (não por workspace).
- Decisão: `terminalId` NÃO entra na partitura; ao adicionar, o renderer recria os terminais (e roda o comando de novo) e religa as conexões via `connection.create`.
- Testes: `core/test/partituras.test.ts` (2), `apps/desktop/test/context-menu.test.ts` (Partituras ponta a ponta entre dois workspaces).
- Não verificado: importar/exportar partitura como arquivo (o produto de referência permite compartilhar); aviso de que o produto de referência grava cópia das responsabilidades em `.referência`.
