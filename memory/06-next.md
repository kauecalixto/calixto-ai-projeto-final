# 06 — O que fazer a seguir

> **Bastão passado em 2026-10-21:** a pedido do Kauê, **todas** as tarefas abaixo ficam com o **Antigravity** (o "dono sugerido" de cada uma foi substituído por isso). A especificação detalhada das tarefas 1 a 3, com o contrato pronto para colar, está em [`handoffs/2026-10-21-claude-para-antigravity-entrega-do-que-falta.md`](handoffs/2026-10-21-claude-para-antigravity-entrega-do-que-falta.md): **comece por ele**. A seção da tarefa 1 abaixo é o resumo; o recado tem as correções (resposta de `scrollback` acima de 1 MiB, que não está listada aqui).

Ordem de prioridade. **Antes de começar uma tarefa, anote no diário** (`07-journal.md`) que você pegou, para o outro agente não duplicar. Critérios de aceitação completos em `docs/spec/acceptance-criteria.md`.

## Tarefa 1 — Expor os terminais pelo protocolo (backend) · sugerida: Claude · **a próxima**
O `PtyManager` (`packages/agents/src/pty/manager.ts`) já está pronto e testado, mas nenhum cliente consegue usá-lo.

Fazer:
1. `packages/protocol/src/schemas.ts`: métodos `terminal.create | list | write | resize | kill | scrollback` (todos com `workspaceId`; params `.strict()`; `shell` só `cmd|powershell`; `data` ≤ 64 KiB) e **eventos** `terminal.data` / `terminal.exit` (nova forma de mensagem do servidor sem `id`: `{v:1, event, params}`). Acrescentar o código de erro `LIMIT_EXCEEDED`.
2. `packages/protocol/src/client.ts`: `onEvent(listener)` com validação por esquema; eventos desconhecidos são ignorados.
3. `packages/agents`: handlers recebem `services` (`{ pty }`); servidor envia eventos **somente a conexões autenticadas**; **cliente lento é derrubado** se `socket.writableLength` passar de um teto (configurável; teste com teto pequeno); `AgentsDaemon.close()` chama `pty.killAll()`; `workspace.delete` chama `pty.killWorkspace()` antes de apagar.
4. Mapear `LimitError` → `LIMIT_EXCEEDED`, `TerminalNotFoundError` → `NOT_FOUND`, `TerminalStateError` → `VALIDATION`.
5. Testes: pela rede (ida e volta, eventos em ordem, isolamento entre workspaces, limites, cliente lento), com o **processo real** (`process.test.ts`), e **mutações** novas em `scripts/mutate.py`.

Pronto quando: AC-004.1 (10 terminais em paralelo, saída só no seu terminal) e AC-004.2 (cancelar encerra a árvore em ≤ 5 s) passam **pela rede**; nenhum evento chega antes do `hello`; matar o daemon à força não deixa shell.

## Tarefa 2 — Encanamento no app e tela de terminal · sugerida: Antigravity (após o contrato da tarefa 1 estar commitado)
- `apps/desktop/src/daemon.ts`: repassar eventos do cliente (e **reanexar** quando o `getClient()` reconectar).
- `main.ts` → `webContents.send("calixto:event", …)`; `preload.cjs` expõe `onEvent(cb)` que **não vaza** o objeto `event` do Electron nem `ipcRenderer`. Atualizar o teste que exige exatamente `["invoke","startupInfo"]`.
- `renderer/`: painel de terminal (novo, ver, escrever, redimensionar, matar). Ao recarregar a página (queda do renderer), **recarregar a lista e o scrollback**.
- **Decisão que precisa do usuário/ADR:** `xterm.js` injeta `<style>`; a CSP atual (`style-src 'self'`) bloqueia. Opções: (a) `style-src 'self' 'unsafe-inline'` só para estilos (com `connect-src 'none'` o risco de exfiltração é pequeno, mas é uma regressão a justificar); (b) nonce de estilo; (c) começar com `<pre>` + campo de entrada sem xterm. **Não relaxe `script-src`.**

## Tarefa 3 — Fechar AC-004.4 por E2E (depende das tarefas 1 e 2)
No Electron real: criar terminal pela interface → `set X=42` → `forcefullyCrashRenderer()` → após o reload o terminal aparece vivo, o scrollback reaparece e `echo %X%` devolve `42` (**mesmo processo**). Fechar o app → nenhum shell nem neto (`PING.EXE`) sobra. Matar o **daemon** à força → shells morrem. Segurança: o renderer não cria comando arbitrário, `write` > 64 KiB é recusado, terminal de outro workspace é "não encontrado".

## Tarefa 4 — Etapa B: canvas · sugerida: Antigravity
Interface `CanvasEngine`; arrastar/redimensionar cartões; seleção múltipla (marquee); conexões `comm/dep/ref` com semântica; snap; grupos; **undo/redo agrupável** (snapshot por `commit`, como no produto de referência; ver o material arquivado fora do repositório); virtualização por viewport. **Portão:** AC-002.5 (2.000 nós + 20 terminais a ≥ 30 fps). Se o `@xyflow/react` não sustentar, escrever ADR e trocar por engine própria. Metas numéricas e máquina de referência: ver decisões abertas.

## Tarefa 5 — Agentes (Etapa C, segunda metade)
Entidade `agent` (migração 4: papel, adaptador, provedor/modelo, diretório autorizado, política); `ProcessAdapter` (Claude Code, Codex em PTY) e `ProviderAdapter` (API). Primitivos de comunicação do FR-006: `ask` (síncrono), `ask` em lote, `check`, notas conectadas, `recruit`. Semântica de conexão em o material arquivado fora do repositório (conexão = permissão de comunicação).

## Tarefas seguintes
6. **Orquestração (D):** grafo `dep`, detecção de ciclo, limites de profundidade/tentativas/tempo/orçamento, aprovação humana.
7. **QA autônomo (E):** nunca declara sucesso sem evidência (PASS exige código de saída 0 **e** execução registrada).
8. **Estabilização (F):** empacotamento e instalador; fuses do Electron e integridade do ASAR; trocar carregamento direto de `.ts` por bundle; ACL do pipe; teste offline (AC-015.1); desempenho; auditoria de licenças (AC-015.2).

## Backlog de paridade com o produto de referência (adicionado em 2026-10-21 a pedido do Kauê)
Comparação de funcionalidades (arquivada fora do repositório): 22 funcionalidades no escopo, **0 completas / 6 parciais / 16 inexistentes**. Ordem dos marcos (cada um só fecha com o portão passando **por execução real**):
1. **M1 Terminais no canvas** = tarefas 2 e 3 acima. Portão: AC-004.4 por E2E.
2. **M2 Agentes conversando** = tarefa 5 + CLI de comunicação (`ask`/`check`/lote/notas) + conexões com semântica. Portão: AC-003.*, AC-006.*. **Leia o "Ponto de projeto" do documento e escreva um ADR antes** (`cleanEnv` remove `CALIXTO_*` dos shells; token por terminal).
3. **M3 Canvas utilizável** = tarefa 4. Portão: AC-002.* (em especial AC-002.5).
4. **M4 Notas, papéis, contas, rotinas, partituras.**
5. **M5 Andares, ambientes extras (WSL/SSH/Docker) e retomada de sessão.**
6. **M6 Empacotamento, atualização, idiomas, atalhos.** Portão: AC-015.* e fuses do Electron (T-11).
Itens fora do escopo pedido (portais, árvore de arquivos, PRs, acesso remoto, chat) **só com decisão do Kauê**.

## Dívidas conhecidas
- Renderer em JS puro e **fora do typecheck**.
- Hook de teste `globalThis.__calixto` no main (só com `CALIXTO_E2E=1`).
- O teste de crash do renderer usa `executeJavaScript` por limitação do Playwright.
- `docs/roadmap.md` e `docs/spec/acceptance-criteria.md` precisam refletir o estado após a tarefa 3.

## Perguntas abertas ao Kauê
Ver o fim de `03-decisions.md` (CSP do xterm; escopo fora do produto de referência; metas de desempenho; confirmação das duas IAs).
