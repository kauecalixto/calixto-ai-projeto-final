# memory/ — leia isto primeiro

Esta pasta é a **memória compartilhada** do projeto entre os agentes que trabalham nele (hoje: Claude Code e Antigravity) e o dono (Kauê). Ela existe para que você entre no projeto **sem depender de nenhuma conversa anterior**.

## Leia nesta ordem (≈ 15 min)
| # | Arquivo | Para quê |
|---|---|---|
| 0 | [`00-project.md`](00-project.md) | O que é o projeto, o que NÃO é, quem é o dono e como ele trabalha |
| 1 | [`01-state.md`](01-state.md) | **Estado real hoje**: o que funciona (com prova), o que está pela metade, o que não existe |
| 2 | [`04-workflow-and-rules.md`](04-workflow-and-rules.md) | **Regras de trabalho e como dois agentes não se atropelam** (obrigatório antes de editar qualquer coisa) |
| 3 | [`05-pitfalls.md`](05-pitfalls.md) | Armadilhas que já custaram horas (Windows, Electron, pnpm, shell, testes) |
| 4 | [`06-next.md`](06-next.md) | Fila de tarefas priorizada, com critério de pronto |
| 5 | [`02-architecture.md`](02-architecture.md) | Mapa da arquitetura e fluxo de dados |
| 6 | [`03-decisions.md`](03-decisions.md) | Índice das decisões (ADRs) com a razão em uma linha |
| — | [`07-journal.md`](07-journal.md) | Diário cronológico. **Acrescente** uma entrada quando terminar algo |
| — | [`handoffs/`](handoffs/) | Recados de agente para agente (modelo em `TEMPLATE.md`). **Comece pelo mais recente.** |
| — | [`probes/`](probes/) | Experimentos reproduzíveis que sustentam afirmações da documentação (limite de 1 MiB, órfãos, ACL do pipe, saída do ConPTY) |

## As 5 regras que não podem ser esquecidas
1. **Evidência antes de afirmação.** Só diga que algo funciona se um teste real rodou e você viu a saída. Registre também o que **não** foi verificado.
2. **Teste de segurança que nunca falha não prova nada.** Depois de escrever uma defesa, remova-a e confirme que algum teste quebra (`python -I scripts/mutate.py`).
3. **Nunca rode `scripts/mutate.py` enquanto outro agente edita o mesmo checkout**: ele reescreve arquivos-fonte no lugar. Use um *git worktree* próprio (ver `04-workflow-and-rules.md`).
4. **Não commite com teste quebrado nem apague teste para ficar verde.** Se um teste está errado, diga por quê no commit.
5. **Separe fato observado / hipótese / decisão de projeto** em qualquer documento.

## Estado em uma frase
Fundação pronta e testada (núcleo, daemon, segredos, backup, app Electron seguro); **o gerenciador de terminais existe e passa nos testes, mas ainda não está ligado ao protocolo nem à interface**; nenhum agente de IA roda ainda.
