# AGENTS.md — instruções para qualquer agente de IA neste repositório

**Projeto:** Calixto AI — plataforma desktop (Windows) para vários agentes de IA num canvas. Código independente, escrito do zero para o Calixto AI.

## Comece aqui
**Leia `memory/README.md` antes de qualquer coisa** e siga a ordem de leitura dele. É a memória compartilhada do projeto: estado real, regras para dois agentes trabalharem juntos, armadilhas e fila de tarefas. O dono (Kauê) escreve em **português (pt-BR)**; responda a ele em português.

## Regras inegociáveis
1. **Trabalhe no seu próprio *git worktree*** (`memory/04-workflow-and-rules.md`). Nunca edite o mesmo diretório que outro agente está usando. `scripts/mutate.py` reescreve arquivos-fonte no lugar: só no seu worktree.
2. **Evidência antes de afirmação.** Só diga que algo funciona depois de rodar o teste real e ver a saída. Diga também o que **não** foi verificado. Nunca simule teste.
3. **Teste de segurança que nunca falha não prova nada.** Remova a defesa e confirme que algum teste quebra (`python -I scripts/mutate.py`).
4. **Não commite com teste quebrado**, não apague teste para ficar verde, não use `--no-verify`.
5. **Código do daemon = só sintaxe apagável do TypeScript** (sem `enum`, `namespace`, *parameter properties*); imports com `.ts`. Há um teste que vigia.
6. **Nunca** leia, copie ou altere arquivos de licença/trial de outros produtos, nem abra ou commite `.env`/credenciais. **Não copie código, nomes, textos ou assets de outros produtos: tudo aqui é do Calixto AI.**
7. Dependências diretas só com **≥ 7 dias** de publicação (ADR 0004). Se o gerenciador de pacotes editar sozinho um arquivo de configuração de segurança, reverta e investigue.
8. Separe **fato observado / hipótese / decisão de projeto** em qualquer documento.
9. Mudou o contrato (`packages/protocol/src/schemas.ts`) ou `apps/desktop/src/{preload.cjs,main.ts}`? Escreva um recado em `memory/handoffs/` e registre no diário (`memory/07-journal.md`).
10. Ao terminar algo relevante, **acrescente uma entrada em `memory/07-journal.md`** e atualize `memory/01-state.md` se o estado mudou.

## Comandos essenciais
```
pnpm install
node apps/desktop/node_modules/electron/install.js   # o pnpm 11 não baixa o binário do Electron
pnpm -r typecheck
pnpm -r test
```
Requisitos: Windows, Node ≥ 24.14, pnpm ≥ 11, Python 3 (só para `scripts/mutate.py`).
