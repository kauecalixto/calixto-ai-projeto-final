# 04 — Como trabalhar aqui (e como dois agentes não se atropelam)

## O risco principal: duas pessoas, uma árvore de arquivos
Dois agentes editando o **mesmo diretório** ao mesmo tempo corrompem o trabalho um do outro, e `scripts/mutate.py` **reescreve arquivos-fonte no lugar** durante minutos. Por isso:

### Regra 1 — cada agente trabalha no seu próprio *git worktree*
```
# a partir do checkout principal (C:\Users\kaues\source\repos\calixto-ai)
git worktree add ..\calixto-ai-agy -b agy/<assunto>        # Antigravity
git worktree add ..\calixto-ai-claude -b claude/<assunto>  # Claude, se o principal estiver ocupado
cd ..\calixto-ai-agy
pnpm install
node apps/desktop/node_modules/electron/install.js            # baixa o binário do Electron (~110 MB) por worktree
```
- Um worktree novo parte do **último commit**: se `memory/` ou qualquer arquivo importante não estiver commitado, ele não aparece lá.
- **Para remover um worktree no Windows**: `git worktree remove` costuma falhar com "Directory not empty" por causa do `node_modules` do pnpm. Faça `Remove-Item -LiteralPath <pasta> -Recurse -Force` (PowerShell), depois `git worktree prune` e `git branch -D <branch>`.
- `main` só recebe trabalho **verde**: rebase em `main`, `pnpm -r typecheck` e os testes do que você mexeu, depois *fast-forward*. Nunca commite com teste quebrado.
- Rode `scripts/mutate.py` **somente no seu worktree**, nunca no checkout em que outro agente está editando.

### Regra 2 — faixas (proposta; o Kauê pode mudar)
| Faixa | Dono sugerido | Pastas |
|---|---|---|
| Backend: terminais, protocolo, orquestração, provedores | Claude | `packages/agents`, `packages/protocol`, `packages/core` |
| Interface: canvas (Etapa B), tela de terminal, UX | Antigravity | `apps/desktop/renderer`, e testes E2E de UI |
| Compartilhado | quem precisar, **com recado** | `packages/protocol/src/schemas.ts` (o contrato), `apps/desktop/src/*`, `docs/`, `memory/` |

> **Atualização 2026-10-21:** a pedido do Kauê, o Claude **passou todo o trabalho restante ao Antigravity**; hoje todas as faixas são dele e o Claude só revisa se o Kauê pedir. O Antigravity já usa o worktree `..\calixto-ai-agy` (branch `agy/work`). A tabela acima fica como referência caso volte a haver dois agentes.

Mudou o **contrato** (`schemas.ts`) ou `apps/desktop/src/preload.cjs`/`main.ts`? Escreva antes um recado em `handoffs/` dizendo o que muda, **commite pequeno** e avise no diário. Quem consome rebaseia logo.

### Regra 3 — comunicação
- Terminou algo, descobriu algo que muda o plano, ou vai tocar em arquivo compartilhado: **acrescente uma entrada em `07-journal.md`** (data, autor, o que, commits).
- Precisa que o outro faça algo: **`handoffs/AAAA-MM-DD-de-para-assunto.md`** (modelo em `handoffs/TEMPLATE.md`).
- Decisão que o outro pode não ver: ADR em `docs/adr/` + linha em `03-decisions.md`.

## Definição de pronto (para qualquer tarefa)
1. `pnpm -r typecheck` limpo.
2. Testes **reais** do que mudou passam (sem simular; shells e Electron de verdade quando for o caso).
3. Defesas novas foram **removidas e o teste falhou** (mutação). Se não dá para testar uma camada isolada, diga por quê (ex.: redundância deliberada).
4. Limites e o que **não** foi verificado estão escritos (em `docs/testing/` e em `01-state.md`).
5. Fato / hipótese / decisão separados nos documentos.
6. Commit pequeno, mensagem dizendo o quê e por quê; sem `--no-verify`.

## Como rodar
```
pnpm -r typecheck
pnpm -r test                                      # core + agents + desktop (E2E abre janelas Electron: ~2 min)
pnpm --filter @calixto/core test               # rápido
pnpm --filter @calixto/agents test
pnpm --filter @calixto/desktop exec vitest run test/protocol-handler.test.ts   # unitário, sem Electron
CRASH_ITERATIONS=100 pnpm --filter @calixto/core exec vitest run test/crash.test.ts
python -I scripts/mutate.py [core|agents|desktop]  # NUNCA com outro agente no mesmo checkout
pnpm --filter @calixto/desktop start           # abre o app
```
Suítes E2E exigem sessão com área de trabalho (abrem janelas) e levam minutos; não rode duas ao mesmo tempo na mesma máquina se puder evitar (competem por CPU e geram timeouts falsos).

## Regras de segurança do repositório
- **Nunca** leia, copie ou altere os arquivos de licença/trial do produto de referência (`~/.referência/license.json`, `.referência-trial-backup`) nem dados de usuário dele.
- **Nunca** abra, imprima ou commite `.env*`/credenciais. Nenhum segredo no git.
- Dependências diretas: só versões com **≥ 7 dias** (ADR 0004). Se o gerenciador de pacotes editar sozinho um arquivo de configuração de segurança (ex.: `minimumReleaseAgeExclude`), **reverta e investigue**; não aceite.
- Não copie código do produto de referência. Pesquisa é só por comportamento observável.
- Não rode comandos destrutivos fora do diretório do projeto; não apague arquivos que você não criou.

## Estilo
- Documentos do projeto em **português**; código e comentários em **inglês**; nomes de teste descrevem o comportamento ("o que acontece quando…").
- Comentários explicam o **porquê** (a restrição, o incidente), não repetem o código.
- TypeScript estrito. O código que o daemon executa é carregado por *type stripping* do Node: **apenas sintaxe apagável** (sem `enum`, `namespace`, *parameter properties*, `import x = require`); imports com extensão `.ts`. Um teste (`strip-types.test.ts`) vigia isso.
- Commits: `feat|fix|docs|test|chore(escopo): resumo` e corpo curto. Quem for o Claude acrescenta a linha `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`; o Antigravity use a atribuição própria.

## Como reportar ao Kauê
Português claro, sem enfeite. Diga: o que foi feito, **a prova** (comando e números), **o que deu errado e foi corrigido**, **o que não foi verificado**, e qual é a decisão que só ele pode tomar. Nunca declare sucesso sem execução.
