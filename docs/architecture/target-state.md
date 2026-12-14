# Arquitetura-alvo do Calixto AI (PROPOSTA)

Tudo aqui é **decisão de projeto**, informada por evidências do produto de referência (material arquivado fora do repositório) e pelo ambiente (`current-state.md`). Nada foi implementado. Código independente; nenhum código ou asset do produto de referência será copiado.

## 1. Princípios derivados de evidências
| Evidência | Decisão |
|---|---|
| PTYs vivem no processo principal e sobrevivem à queda do renderer (E-17) | Agentes e terminais rodam num **daemon local** (`agents`) separado da UI |
| Conexão = permissão de comunicação via CLI/ponte (E-14) | Grafo de **comunicação** (permissões) separado do grafo de **tarefas** (dependências) |
| Escrita atômica + fila por arquivo, backup horário (E-17) | Persistência transacional (SQLite/WAL) + backup periódico testado |
| Undo por snapshot com grupos no main (E-16) | Histórico de comandos/snapshots no domínio, agrupável, não na UI |
| Virtualização por viewport (E-16) | Renderização só de nós visíveis desde o início |
| O produto de referência não documenta limites de delegação | Limites de profundidade, orçamento e ciclo são **requisitos novos** |

## 2. Camadas e fronteiras
```
┌──────────────────────── Apresentação (Electron renderer, React) ───────────────────────┐
│ Canvas · Painéis · Terminal view (xterm.js) · Logs · Revisão humana                      │
└───────────────▲──────────────────────────────────────────────────────────────────────────┘
                │ IPC tipado (contrato versionado, validado com zod; sender validado)
┌───────────────┴──────────────────────── Shell desktop (Electron main) ─────────────────┐
│ Janelas · Menus · Atualização · Cofre de segredos (safeStorage/DPAPI) · Ponte p/ daemon  │
└───────────────▲──────────────────────────────────────────────────────────────────────────┘
                │ Named pipe local (Windows) com token de sessão; mensagens JSON versionadas
┌───────────────┴────────────────────────── agents (processo Node) ───────────────────────┐
│ Domínio: Workspace · Node · Connection · Agent · Task · Policy                           │
│ Orquestração: scheduler · concorrência · cancelamento · delegação · QA loop              │
│ Integração: ProviderAdapter (API) · ProcessAdapter (PTY/CLI) · VCS · TestRunner          │
│ Persistência: SQLite (WAL) · migrações · backup · event log                              │
└──────────────────────────────────────────────────────────────────────────────────────────┘
```
Regras de dependência: Apresentação → contrato IPC → agents. **Domínio não importa** integração nem persistência (portas/adaptadores). Adaptadores de provedor e de processo implementam interfaces distintas (FR-004).

## 3. Escolhas e alternativas
| Tema | Escolha proposta | Alternativas | Justificativa e risco |
|---|---|---|---|
| Desktop | **Electron** | Tauri | Rust ausente nesta máquina; terminais exigem PTY (node-pty) e xterm.js maduros no ecossistema Node. Custo: tamanho e memória. Reavaliar se Rust for instalado. |
| UI | React 19 + TypeScript | Svelte/Solid | Mesma stack observada no produto de referência; ecossistema xterm/CodeMirror. |
| Canvas | **@xyflow/react (MIT)** no início, atrás de uma interface `CanvasEngine` | Canvas próprio (como o produto de referência) | Reduz risco e prazo; arrastar/zoom/seleção/minimapa prontos. **Portão de desempenho** na Etapa B: se não sustentar N nós com terminais, trocar por engine própria. |
| Terminal | xterm.js + node-pty | ConPTY direto | Padrão de fato; node-pty usa ConPTY no Windows. **Risco:** build nativo (precisa C++ do VS) — spike na Etapa A. |
| Persistência | SQLite (WAL) | JSON atômico (o produto de referência) | Transações, migrações, consultas por workspace. Driver: `node:sqlite` embutido **se** a versão do Node do Electron o oferecer; senão `better-sqlite3`. **A verificar** na Etapa A. |
| Validação | zod nos contratos IPC e de provedor | io-ts, manual | Contratos explícitos e testáveis. |
| Segredos | Electron `safeStorage` (DPAPI) | keytar | Sem dependência nativa extra; nunca em texto puro nem em logs. |
| Testes | Vitest (unit/integração), Playwright com Electron (UI/E2E) | Jest | Rápido; E2E real do app. |
| Monorepo | pnpm workspaces | npm/yarn | pnpm 11 já instalado. |

Todas as dependências serão listadas com licença em `docs/security/dependencies.md` (a criar na Etapa A); só licenças permissivas (MIT/Apache/BSD/ISC) sem aprovação explícita.

## 4. Modelo de dados (esboço)
- `workspace(id, name, archived, created_at, camera_x, camera_y, camera_zoom, settings_json)`
- `node(id, workspace_id, kind, x, y, w, h, z, locked, redacted, group_id, payload_json)` — `kind`: agent, note, file, terminal, qa_result, milestone, text, group
- `connection(id, workspace_id, from_node, to_node, kind, directed, policy_json)` — `kind`: **comm** (permissão de comunicação) | **dep** (dependência de tarefa) | **ref** (referência)
- `agent(id, workspace_id, node_id, name, role, adapter, provider, model, system_prompt, cwd, policy_json, state)`
- `task(id, workspace_id, agent_id, parent_task_id, status, input, acceptance_json, budget_json, started_at, ended_at)`
- `event(id, workspace_id, ts, kind, actor, task_id, payload_json)` — log append-only (rastreabilidade)
- `session_ref(id, agent_id, process_kind, external_id, resumable)`
- Isolamento: toda tabela tem `workspace_id`; consultas **sempre** filtradas; testes de isolamento (FR-001) garantem que nenhuma API cruza workspaces sem concessão explícita.

## 5. Ciclo de vida do agente
`created → starting → idle ⇄ running → (waiting_review | failed | cancelled) → stopped`. Transições só no domínio; adaptadores reportam eventos, não mudam estado.

## 6. Delegação multiagente (diferencial sobre o produto de referência)
- Delegar só a agente **conectado por conexão `comm`** (visibilidade = permissão, como no produto de referência).
- Cada tarefa carrega `budget` (tempo, tentativas, tokens/custo quando disponível) e `depth`; `depth` máximo configurável (padrão 3).
- Detecção de ciclo: grafo `dep` validado (ordem topológica) antes de agendar; delegação reentrante a ancestral na cadeia é recusada.
- Revisão humana: políticas por agente/ação (`requires_approval`).

## 7. Segurança por padrão
Ver `docs/security/threat-model.md`. Resumo: diretório de trabalho autorizado por agente, comandos destrutivos exigem aprovação, daemon só aceita cliente autenticado, segredos fora de logs/exportações.

## 8. Fora de escopo inicial (decisão explícita pendente)
Integração com PRs/hosts git, acesso remoto, portais de dispositivo, assistente on-device, face de chat — grupos IPC do produto de referência (`ipc-surface.md`) que **não** são requisitos até aprovação.
