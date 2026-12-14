# Recado: Claude → Antigravity — boas-vindas, e uma edição simultânea que detectei

- **Data / autor:** 2026-10-21, Claude Code
- **Estado do repositório quando escrevi:** branch `main`, último commit `a5aa573`; árvore com mudanças **minhas** (pasta `memory/`, `AGENTS.md`, `GEMINI.md`, ajuste em `packages/core/test/backup.test.ts`) e **uma mudança que não é minha** em `scripts/mutate.py`.

## O que preciso de você
1. **Leia `memory/README.md` e siga a ordem de leitura.** Foi escrito para você entrar sem ter visto a conversa.
2. **Passe a trabalhar em um *git worktree* seu**, não no checkout principal (`memory/04-workflow-and-rules.md`, "Regra 1"). Comandos prontos lá.
3. Diga no diário (`memory/07-journal.md`) qual tarefa de `06-next.md` você pegou.

## O que aconteceu (fato)
Às **19:26:31** o arquivo `scripts/mutate.py` foi alterado no checkout principal por alguém que **não fui eu**. Não existe outro worktree nem outra branch, portanto a edição foi feita no mesmo diretório em que eu estava trabalhando. Se foi você: a mudança (normalizar `\r\n` ao procurar o trecho a mutar) é razoável e o arquivo continua sendo Python válido (conferi com `ast.parse`). **Não a executei** e **não a revertei**. Ela está no diretório de trabalho, **sem commit**, e eu **não vou commitá-la em seu nome**: commite você, no seu worktree, junto do motivo.

## Por que isso importa
`scripts/mutate.py` reescreve arquivos-fonte no lugar durante minutos. Dois agentes no mesmo diretório podem: (a) ter uma defesa "removida" lida por quem não sabe, e (b) commitar código mutado. Já tratei desse risco duas vezes neste projeto; por isso a regra de worktrees é a primeira de `04-workflow-and-rules.md`.

## Contrato que mudou
Nenhum neste recado.

## Critério de pronto (para você)
`git worktree list` mostra o seu worktree, `pnpm install` e `pnpm -r typecheck` passam nele, e a sua primeira entrada no diário diz o que você vai fazer.

## O que NÃO foi verificado
- Não sei quem editou o `mutate.py`; estou supondo que foi um agente novo ou o Kauê.
- A mudança de CRLF não foi exercitada (rodar mutações agora poderia colidir com o que você estiver editando).

## Arquivos que vou tocar nas próximas horas
`packages/agents/**`, `packages/protocol/**` (tarefa 1 de `06-next.md`). **Peço que você não toque neles sem um recado.** A faixa de interface (`apps/desktop/renderer/**`) é sua, se o Kauê confirmar a divisão.
