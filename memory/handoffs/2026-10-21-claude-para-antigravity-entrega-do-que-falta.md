# Recado: Claude → Antigravity — entrega do que falta para finalizar o projeto

- **Data / autor:** 2026-10-21, Claude Code, **a pedido do Kauê** ("passa o que falta para ele finalizar").
- **Estado do repositório quando escrevi:** `main` em `adebfc3`, árvore limpa. Seu worktree `agy/work` está no mesmo commit. **Antes de começar:** `git -C ..\calixto-ai-agy merge main` (ou rebase) para receber este recado.
- **Mudança de papéis:** daqui para frente **você é o dono de todas as faixas** (backend, protocolo, interface). Eu só reviso se o Kauê pedir. Não existe mais "faixa do Claude".

## Missão
Terminar o roadmap (`docs/roadmap.md`), na ordem de `memory/06-next.md`. Cada etapa só vale quando o **portão** dela passa **por execução real**. Comece pela **Tarefa 1**, que destrava todo o resto.

Leia antes de codar (≈15 min): `memory/README.md` → `01-state.md` → `04-workflow-and-rules.md` → `05-pitfalls.md`. As regras de `AGENTS.md` valem integralmente.

---

## TAREFA 1 — Expor os terminais pelo protocolo (comece aqui)
**Estado:** `packages/agents/src/pty/manager.ts` (`PtyManager`) está pronto, com 13 testes. **Nenhum cliente consegue usá-lo.** Vocabulário que o manager já fornece: `create(workspaceId,{shell,cols,rows})`, `write`, `resize`, `kill` (async; encerra a árvore), `list`, `scrollback`, `killWorkspace`, `killAll`, `onEvent(listener)`; erros `LimitError`, `TerminalNotFoundError`, `TerminalStateError`.

### 1a. Contrato (`packages/protocol/src/schemas.ts`) — proposta pronta para colar
```ts
export const SHELLS = ["cmd", "powershell"] as const;   // sem comando arbitrário vindo do renderer: de propósito

const terminalSchema = z.object({
  id: z.string(), workspaceId: z.string(), shell: z.enum(SHELLS), pid: z.number().int(),
  cols: z.number().int(), rows: z.number().int(),
  state: z.enum(["running", "exited"]), exitCode: z.number().int().nullable(), createdAt: z.string(),
});
const dim = (max: number) => z.number().int().min(1).max(max);

"terminal.create":     method(ws.extend({ shell: z.enum(SHELLS).optional(), cols: dim(500).optional(), rows: dim(200).optional() }).strict(), terminalSchema),
"terminal.list":       method(ws.strict(), z.array(terminalSchema)),
"terminal.write":      method(ws.extend({ terminalId: id, data: z.string().max(65536) }).strict(), z.object({})),
"terminal.resize":     method(ws.extend({ terminalId: id, cols: dim(500), rows: dim(200) }).strict(), z.object({})),
"terminal.kill":       method(ws.extend({ terminalId: id }).strict(), z.object({})),
"terminal.scrollback": method(ws.extend({ terminalId: id }).strict(), z.object({ data: z.string(), truncated: z.boolean() })),
```
**Eventos** (novo tipo de mensagem do servidor, **sem `id`**, nunca antes do `hello`):
```ts
export const eventSchemas = {
  "terminal.data": z.object({ id: z.string(), workspaceId: z.string(), data: z.string() }),
  "terminal.exit": z.object({ id: z.string(), workspaceId: z.string(), exitCode: z.number().int(), signal: z.number().int().nullable() }),
};
// no fio:  {"v":1,"event":"terminal.data","params":{...}}\n
```
Acrescente `"LIMIT_EXCEEDED"` a `ERROR_CODES`. Mapeamento no servidor: `LimitError → LIMIT_EXCEEDED`, `TerminalNotFoundError → NOT_FOUND`, `TerminalStateError → VALIDATION`.

### 1b. Cliente (`packages/protocol/src/client.ts`)
`onEvent(listener): () => void`. Em `#handleLine`, uma linha com chave `event` é validada por `eventSchemas` e entregue; evento desconhecido ou inválido é **ignorado**. Linhas com `ok` continuam sendo respostas.

### 1c. Servidor e handlers (`packages/agents`)
- Handlers passam a receber `services`: `(ctx, params, services: { pty: PtyManager })`, e podem ser **assíncronos** (`kill`, `workspace.delete`). O despacho em `server.ts` precisa de `await` com o mesmo `try/catch`/`mapError`. Respostas podem sair fora de ordem entre pedidos diferentes; o cliente já correlaciona por `id`.
- Manter um `Set` de sockets **autenticados**; `pty.onEvent` envia só a eles. **Regra de ouro: nada é enviado antes do `hello`** (o pipe é legível por todos, ver T-03).
- **Cliente lento:** se `socket.writableLength` passar de um teto (opção `maxClientBacklogBytes`, padrão 4 MiB), destrua **aquele** socket (os outros seguem). Teste com teto pequeno (ex.: 64 KiB) e um cliente que não lê.
- `workspace.delete` → `await services.pty.killWorkspace(id)` **antes** de apagar no `core`.
- `AgentsDaemon.close()` → `await pty.killAll()`. `main.ts` já chama `daemon.close()` no encerramento.

### 1d. ⚠️ ARMADILHA que eu achei e **não tratei**: `scrollback` pode estourar 1 MiB
O scrollback guarda até 256 K **caracteres**. Em JSON, cada ESC (`\u001b`) vira 6 bytes; saída do ConPTY é cheia de escapes. Pior caso ≈ 1,5 MiB > `MAX_LINE_BYTES`. O **cliente destrói o socket** ao receber linha maior que isso e o servidor também recusa. **Verificado por execução:** um servidor falso que responde com uma linha de 1.258.334 bytes faz `client.request()` falhar com `CONNECTION_CLOSED` e o cliente fica fechado (script descartável, não está no repositório). **Trate:** devolva só o final do scrollback que caiba (~700 KiB já escapado) e `truncated: true`; teste com 256 K de `\u001b`. Idem para qualquer evento: o manager já fatia em ≤ 32 K caracteres, ok.

### 1e. Testes e mutações (obrigatórios)
- Pela rede (`packages/agents/test/`): ida e volta; eventos em ordem e **nenhum depois do exit**; isolamento entre workspaces pela rede; limites (`LIMIT_EXCEEDED`); `write` > 64 KiB recusado; evento **não** chega a conexão não autenticada; cliente lento é derrubado e o daemon segue; scrollback gigante dentro do limite.
- Processo real (`process.test.ts`): terminal pelo daemon lançado como o app o lança; matar o daemon à força → shell morre.
- Mutações novas em `scripts/mutate.py` (remover: auth do broadcast, teto de cliente lento, `killWorkspace` no delete, truncagem do scrollback) — **todas precisam falhar algum teste**.
- Lembrete: o código do daemon só pode usar **sintaxe apagável** (sem `enum`/`namespace`/*parameter properties*); o teste `strip-types.test.ts` vigia.

**Pronto quando:** AC-004.1 (10 terminais em paralelo; saída só no seu) e AC-004.2 (cancelar encerra a árvore em ≤ 5 s) passam **pela rede**; nenhum evento antes do `hello`; matar o daemon não deixa shell; `pnpm -r typecheck` limpo; suíte verde.

---

## TAREFA 2 — Encanamento no app e tela de terminal
- `apps/desktop/src/daemon.ts`: `DaemonHandle.onEvent(listener)` mantém o conjunto de ouvintes e **reanexa em cada reconexão** (`getClient()` cria um cliente novo). Eventos perdidos no intervalo: o renderer deve **recarregar a lista e o scrollback** ao receber um evento sintético `daemon.reconnected` (você define).
- `main.ts`: `mainWindow.webContents.send("opencanvas:event", evento)` — **só** para a janela confiável.
- `preload.cjs`: exponha `onEvent` **sem vazar o objeto `event` do Electron nem `ipcRenderer`**:
  ```js
  onEvent: (callback) => {
    if (typeof callback !== "function") return () => {};
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("opencanvas:event", listener);
    return () => ipcRenderer.removeListener("opencanvas:event", listener);
  },
  ```
  Atualize o teste de segurança que exige **exatamente** `["invoke","startupInfo"]` para `["invoke","onEvent","startupInfo"]` e acrescente um teste de que o callback nunca recebe `sender`/`ports`.
- `renderer/`: painel de terminal (novo, ver, escrever, redimensionar, matar). Ao **recarregar a página** (queda do renderer) liste os terminais e busque o scrollback.
- **O texto do terminal é entrada não confiável:** renderize com `textContent` ou escreva num emulador; **nunca** `innerHTML`.
- **Decisão que é do Kauê (não decida sozinho):** o `xterm.js` injeta elementos `<style>` e a CSP atual (`style-src 'self'`) os bloqueia. **Faça primeiro a opção (c)**: `<pre>` com remoção de sequências ANSI + campo de entrada, que não mexe na CSP e já fecha o AC-004.4. Se o Kauê autorizar, depois avalie xterm.js com `style-src 'self' 'unsafe-inline'` (**nunca** relaxar `script-src`) ou nonce de estilo; registre num ADR.

## TAREFA 3 — Fechar AC-004.4 por E2E em Electron real
Um teste só, em `apps/desktop/test/`: criar terminal pela interface → `set X=42` → `forcefullyCrashRenderer()` → depois do reload o terminal está vivo, o scrollback reapareceu e `echo %X%` devolve **42** (mesmo processo). Fechar o app → nenhum shell nem neto (`PING.EXE`) sobra (use `tasklist` antes/depois). Matar o **daemon** à força → shells morrem. Segurança: o renderer não cria comando arbitrário, `write` > 64 KiB é recusado, terminal de outro workspace é "não encontrado". **Pós-crash use `webContents.executeJavaScript`** (helper `evalInRenderer`), não o `Page` do Playwright (fica preso em "Target crashed").
Depois: atualize `docs/spec/acceptance-criteria.md`, `docs/security/threat-model.md` (T-01, T-09), `docs/testing/etapa-a-resultados.md`, `memory/01-state.md` e o diário.

---

## O RESTO DO ROADMAP (ordem; detalhes em `memory/06-next.md`)
| # | O quê | Portão |
|---|---|---|
| 4 | **Etapa B — canvas:** interface `CanvasEngine`, arrastar/redimensionar, seleção múltipla, conexões `comm/dep/ref`, snap, grupos, undo/redo agrupável, virtualização | AC-002.* e **AC-002.5** (2.000 nós + 20 terminais ≥ 30 fps; se o `@xyflow/react` falhar, ADR e engine própria) |
| 5 | **Agentes:** entidade `agent` (migração 4), `ProcessAdapter` (Claude Code, Codex em PTY), `ProviderAdapter` (API), primitivos `ask`/lote/`check`/notas/`recruit` | AC-003.*, AC-006.* |
| 6 | **Orquestração:** grafo `dep` + ciclos, limites de profundidade/tentativas/tempo/orçamento, aprovação humana | AC-005.*, AC-006.* |
| 7 | **QA autônomo:** PASS só com código de saída 0 **e** execução registrada | AC-007.* |
| 8 | **Estabilização:** empacotamento/instalador; fuses do Electron e integridade do ASAR; trocar o carregamento direto de `.ts` por bundle; ACL do pipe; teste **offline** (AC-015.1); auditoria de licenças (AC-015.2); desempenho | AC-008/009/015 |
| 9 | Paridade opcional: andares, papéis, rotinas, atalhos | a critério do Kauê |

## Como trabalhar (resumo; o completo está em `04-workflow-and-rules.md`)
1. Seu worktree: `C:\Users\kaues\source\repos\calixto-ai-agy` (branch `agy/work`). Mantenha `main` recebendo só trabalho **verde** (rebase, `pnpm -r typecheck`, testes, fast-forward).
2. **`pnpm -r --no-bail test`** para ver todas as falhas; `pnpm -r test` para na primeira.
3. **Mutação:** depois de cada defesa, remova-a e confirme que um teste falha (`python -I scripts/mutate.py <prefixo>`). No seu worktree, nunca em outro lugar.
4. A cada entrega: uma entrada em `memory/07-journal.md`, atualização de `memory/01-state.md`, commits pequenos.
5. Registre o que **não** foi verificado. Nunca simule teste.

## Verificado vs. NÃO verificado (por mim, até aqui)
- **Verificado:** `PtyManager` com shell real (eco, código de saída, resize visto por um filho, árvore morta, isolamento, limites, scrollback limitado, ambiente saneado); matar o daemon à força derruba shell e neto no mesmo console; suíte completa verde 3× seguidas (120 testes).
- **NÃO verificado:** qualquer coisa de terminal pelo protocolo/interface; neto que se desanexa do console; canvas além do mínimo; desempenho; offline; empacotamento.
- **Instabilidade sem causa:** o teste `AC-001.6` do desktop falhou **uma vez** e não reproduziu em 4 execuções. Se acontecer com você, **capture a mensagem completa** antes de rodar de novo e anote no diário.

## Quando parar e perguntar ao Kauê (não decida sozinho)
CSP do `xterm.js`; escopo fora do produto de referência (PRs, remoto, portais, chat); metas numéricas e máquina de referência do canvas; qualquer ação que saia da máquina (publicar, enviar); instalar Ghidra/Hopper; confirmar que as "duas IAs" são Claude Code + Codex.

## Arquivos que eu NÃO vou mais tocar
Todos. A partir deste commit eu não edito o repositório, salvo se o Kauê pedir revisão.
