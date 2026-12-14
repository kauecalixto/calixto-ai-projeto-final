# 02 — Arquitetura (mapa rápido)

Detalhe e justificativas: `docs/architecture/target-state.md` e os ADRs. Aqui só o que você precisa para se orientar.

```
 Renderer (HTML/JS puro, sandbox)  ── 2 funções expostas: invoke / startupInfo (+ onEvent, quando houver terminais)
        │ IPC (Electron)                         NÃO confia no renderer: valida remetente, método e parâmetros
 Processo principal (apps/desktop/src)  ── janela, protocolo opencanvas://app, CSP, reconexão, lança o daemon
        │ named pipe local + token de sessão (NDJSON, versão 1)
 agents (packages/agents)  ── processo SEPARADO, roda sob o Node do Electron (ELECTRON_RUN_AS_NODE)
        │   handlers finos ─────────────► packages/core (SQLite WAL, migrações, backup, segredos)
        └── PtyManager (node-pty / ConPTY) ─► shells reais
```

## Regras de dependência
- `renderer → (IPC) → main → (pipe) → agents → core`. O **domínio (`core`) não conhece** Electron, pipe nem PTY.
- `packages/protocol` **não depende de `core`** (o renderer pode importar os esquemas sem arrastar `node:sqlite`). As constantes são duplicadas e um teste garante que são idênticas.
- Toda função de dados recebe o `workspaceId` e filtra por ele; um id de outro workspace é "não encontrado". O banco reforça com chave estrangeira composta.

## Fluxo de uma chamada
1. Renderer: `window.calixto.invoke("workspace.create", {name})`
2. Main: confere que o remetente é nossa página → valida método (`methods` do protocolo) e parâmetros (zod) → `getClient()` (reconecta se preciso) → pipe
3. agents: autenticado? → valida de novo → handler → `core` → resposta `{ok, result}` ou `{ok:false, error:{code,message}}` (nunca stack)

## Protocolo (`packages/protocol/src/schemas.ts`)
- Uma mensagem JSON por linha. Limite **1 MiB**: o **cliente recusa** antes de enviar (senão o daemon derruba a conexão).
- A primeira mensagem tem de ser `hello` com o token. O servidor **nunca envia nada antes da autenticação** (o pipe é legível por todos: ver T-03).
- `methods` é a lista oficial. Parâmetros são `.strict()`: chave desconhecida = `INVALID_PARAMS`.
- Códigos de erro: `UNAUTHENTICATED, BAD_REQUEST, INVALID_PARAMS, METHOD_NOT_FOUND, NOT_FOUND, VALIDATION, INTERNAL`. (Ao expor terminais, acrescente `LIMIT_EXCEEDED`.)

## Dados (SQLite, `packages/core/src/migrations.ts`)
`workspace, node, connection, event` (migração 1) · `secret` (2) · `app_state` (3). Migrações são transacionais; um banco de versão **mais nova** é recusado e **não** movido. Segredos ficam cifrados (DPAPI) e fora de backups.

## Processos e ciclo de vida
- O daemon morre quando o stdin fecha (ou seja, quando o app fecha ou morre) → sem órfãos. Consequência assumida: se o processo **principal** morrer, o daemon e os terminais morrem juntos (ADR 0005). "Sobrevive à queda" vale para o **renderer**.
- Terminais pertencem ao **daemon**, não a um cliente: quem reconecta vê o terminal vivo e pode ler o `scrollback`.

## Segurança em uma olhada
Janela: `contextIsolation`, `sandbox`, sem `nodeIntegration`. CSP restritiva (`connect-src 'none'`, sem inline). Toda rede da sessão é cancelada. Navegação/`window.open` recusados. Servidor de arquivos próprio com contenção de caminho. Detalhe: `docs/security/threat-model.md`.
