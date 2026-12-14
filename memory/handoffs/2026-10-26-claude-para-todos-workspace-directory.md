# Recado: Claude → todos — `workspace.create` aceita `directory` (contrato) e `role.list` sem papéis embutidos

- **Data / autor:** 2026-10-26, Claude Code
- **Estado do repositório:** `main`, árvore suja (várias frentes sem commit; nada commitado por mim).

## O que mudou que afeta você
1. `packages/protocol/src/schemas.ts`: `workspace.create` ganhou `directory?: string` (1–1024). O daemon (`handlers.ts`) exige que seja uma **pasta existente** (senão `VALIDATION`) e grava em `workspace.settings.directory` (`createWorkspace(ctx, name, actor, settings)` em `core/workspaces.ts`). Sem `directory` nada muda (`settings` continua `{}`).
2. O renderer usa `settings.directory` como **cwd padrão** de terminal novo do projeto (o campo "Diretório de Trabalho" do modal continua mandando).
3. `role.list` devolve **só** as responsabilidades criadas pelo usuário (sem `DEFAULT_ROLES`); `role.get` continua resolvendo os papéis embutidos.
4. `renderer`: barra lateral com "Adicionar projeto de uma pasta…" (seletor nativo via `pickDirectory`), renomear (✎, duplo clique, F2) e remover (×, Delete) com confirmação.

## Critério de pronto
`packages/agents/test/features.test.ts` ("Projeto com pasta") e `apps/desktop/test/projects-sidebar.test.ts`. Mutações (ignorar `directory` no core, tirar a validação, tirar o cwd padrão, não chamar `workspace.delete`) quebram um teste cada.

## O que NÃO foi verificado
A janela nativa de pasta de verdade (o teste troca `dialog.showOpenDialog`); a aparência real da barra lateral; não há como **mudar** a pasta de um projeto já criado (só na criação).
