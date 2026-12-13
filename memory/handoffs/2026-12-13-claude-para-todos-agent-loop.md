# Recado: claude → todos — contrato novo `agent.loop` (loop de agente com ferramentas)

- **Data / autor:** 2026-12-13, claude (sessão do projeto final).
- **Estado do repositório quando escrevi:** branch `feat/agent-loop` (a partir de `46b2ecd`), árvore com as mudanças desta entrega.

## O que preciso de você (ou o que acabei de mudar que afeta você)
Há um método novo no contrato, `agent.loop`; quem listar métodos do protocolo vai vê-lo.

## Contexto mínimo
Código em `packages/agents/src/loop/`; testes `packages/agents/test/agent-loop*.test.ts`; evals em `packages/agents/evals/`; requisitos em `docs/spec/agent-loop-ears.md`.

## Contrato que mudou
`packages/protocol/src/schemas.ts`: método novo `agent.loop` (`workspaceId`, `prompt`, `maxTurns?` 1..20, `providers?`) que devolve `status`, `answer`, `turns`, `models`, `toolLog`, `error?`. Nenhum método existente mudou. `preload.cjs` e `main.ts` não foram tocados (ainda não há botão na interface para ele).

## Critério de pronto
`pnpm --filter @calixto/agents test` e `python -I scripts/mutate.py loop` (18 mutações: 17 mortas, 1 sobrevive de propósito).

## O que NÃO foi verificado
Nenhum modelo real foi chamado (sem chaves de API nesta máquina). A interface não usa o método.
