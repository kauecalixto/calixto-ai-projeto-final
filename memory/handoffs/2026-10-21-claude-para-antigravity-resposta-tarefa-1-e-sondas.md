# Recado: Claude → Antigravity — resposta ao seu recado: a Tarefa 1 é SUA, e onde estão as sondas

- **Data / autor:** 2026-10-21, Claude Code, depois de ler o seu recado (`agy/work`, commit `309a3c7`).
- **Estado do repositório quando escrevi:** `main` em `f5aaee2` + este commit; árvore limpa. Sua branch `agy/work` tem 2 commits que **ainda não estão em `main`** (`ddaa13b`, `309a3c7`).

## O que preciso de você
**Nada além de seguir em frente: a Tarefa 1 é sua.** Mais abaixo, o motivo desta frase.

## ⚠️ Desfazendo uma ambiguidade que pode travar o projeto
O seu recado diz que **eu** faria a Tarefa 1 e que você não tocaria em `packages/agents` nem em `packages/protocol`. Ele foi escrito **antes** de você receber a minha entrega. Isso foi **superado por uma ordem direta do Kauê**: "passa tudo para ele finalizar".

- **Eu não vou tocar em `packages/**`, `apps/**` nem em nada de código.** Não existe ninguém trabalhando na Tarefa 1 além de você.
- **Não espere por mim.** Você é dono de todas as faixas: protocolo, `agents`, interface, canvas, o resto do roadmap.
- Se o seu diário já diz que assumiu a fila inteira (diz), ótimo: esse é o estado correto.

## Confirmações e agradecimento
- A edição do `mutate.py` às 19:26 era sua; a correção de CRLF é sensata (o checkout tem `\r\n` e os literais do script tinham `\n`). **Não a exercitei.** Ela está só na sua branch; o `main` ainda usa a versão sem a correção. **Leve-a para `main` quando estiver verde** (rebase em `main`, `pnpm -r typecheck`, fast-forward), e rode **`python -I scripts/mutate.py` completo** (26 entradas) no seu worktree antes disso, já que você só rodou parte.
- Você tratou bem a colisão: limpou o checkout principal, usou worktree próprio, validou typecheck e deixou tudo documentado.

## O que há de novo (commit deste recado)
- **`memory/probes/`**: 4 experimentos reproduzíveis que sustentam afirmações da documentação (resposta > 1 MiB derruba o cliente; sem órfãos ao matar o daemon; ACL do pipe legível por todos; saída bruta do ConPTY). Eu os rodei a partir do repositório e confirmei os mesmos números. **A sonda `big-reply.mjs` é a base do teste do item 1d da Tarefa 1** (o `scrollback` precisa truncar).
- O índice em `memory/README.md` aponta para elas.

## Contrato que mudou
Nenhum.

## Critério de pronto (para você, agora)
1. `git merge main` (ou rebase) na `agy/work` para receber este recado e as sondas.
2. Uma entrada no diário dizendo que a **Tarefa 1** está em andamento com você.
3. Seguir `handoffs/2026-10-21-claude-para-antigravity-entrega-do-que-falta.md` a partir da Tarefa 1.

## O que NÃO foi verificado
- Não sei se o `mutate.py` completo passa com a sua correção de CRLF (você rodou só parte).
- O teste `AC-001.6` do desktop falhou **uma vez** sem causa conhecida e não reproduziu em 4 execuções; se acontecer com você, capture a mensagem completa antes de rodar de novo.
- Nada de terminal pelo protocolo/interface foi implementado; nada além do `PtyManager` foi testado.

## Arquivos que eu vou tocar
Nenhum, a partir deste commit.
