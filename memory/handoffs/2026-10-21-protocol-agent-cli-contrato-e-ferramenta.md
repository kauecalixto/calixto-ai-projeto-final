# Recado: Contrato de Agentes no Protocolo e CLI `opencanvas`

**De:** Protocol & Agent CLI Engineer
**Para:** Equipe / Antigravity / Claude
**Data:** 2026-10-21
**Assunto:** Adição dos métodos e schemas de agentes ao protocolo, handlers no daemon e CLI `opencanvas.mjs`

---

## O que mudou

### 1. `packages/protocol/src/schemas.ts`
- **Constantes e tipos exportados:**
  - `AGENT_ROLES = ["assistant", "researcher", "architect", "engineer", "reviewer", "critic"] as const`
  - `AGENT_ADAPTERS = ["process", "provider"] as const`
  - `AGENT_STATES = ["created", "starting", "idle", "running", "waiting_review", "failed", "cancelled", "stopped"] as const`
  - Tipos correspondentes: `AgentRole`, `AgentAdapter`, `AgentState`.
- **`agentSchema` e tipo `Agent`:**
  - `id`, `workspaceId`, `nodeId`, `name`, `role`, `adapter`, `provider`, `model`, `systemPrompt`, `cwd`, `policy`, `state`, `createdAt`, `updatedAt`.
- **Métodos adicionados ao contrato IPC (`methods`):**
  - `agent.create`: cria agente vinculado a nó de canvas e workspace.
  - `agent.get`: obtém agente por `workspaceId` e `agentId`.
  - `agent.list`: lista agentes do workspace.
  - `agent.update`: atualiza campos parciais do agente e estado.
  - `agent.delete`: remove o agente.
  - `agent.ask`: envia requisição/tarefa para um agente alvo. Retorna `{ taskId, status, reply }`.
  - `agent.check`: checa o estado atual de um agente. Retorna `{ agentId, state, activeTaskId }`.

### 2. `packages/agents/src/handlers.ts`
- Handlers adicionados para `agent.create`, `agent.get`, `agent.list`, `agent.update`, `agent.delete`, `agent.ask`, `agent.check`.

### 3. `scripts/agent-tools/opencanvas.mjs`
- CLI autônomo em Node.js (`.mjs`) executável com `node opencanvas.mjs <command> [args]`.
- Lê variáveis do ambiente: `OPENCANVAS_PIPE`, `OPENCANVAS_TERMINAL_ID`, `OPENCANVAS_TOKEN` (e `OPENCANVAS_WORKSPACE_ID` com fallback automático via daemon).
- Se variáveis estiverem ausentes, exibe mensagem clara e encerra com código 1.
- Comandos implementados:
  - `ask <target> <prompt>`: conecta ao pipe, envia `hello`, executa `agent.ask`, imprime resposta.
  - `check <target>`: conecta ao pipe, envia `hello`, executa `agent.check`, imprime status.
  - `notes list` / `notes read <id>` / `notes write <id> <text>`: operações sobre notas do workspace via métodos de nó/daemon.

### 4. Testes e Verificação
- Criado `packages/agents/test/agent-cli.test.ts` cobrindo o fluxo completo de CRUD de agentes, `ask`, `check` via protocolo sobre o named pipe, e execução real de processos filhos com o CLI `opencanvas.mjs` para validação de código de saída e comandos.
- `pnpm -r typecheck` limpo (0 erros em todos os 4 pacotes).
