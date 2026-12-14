# Roadmap (PROPOSTA — aguarda aprovação; nada implementado)

Esforço relativo: **S** ≈ dias, **M** ≈ 1–2 semanas, **L** ≈ 3–5 semanas, **XL** > 5 semanas (equipe pequena; estimativa grosseira, sem base histórica). Regra: não avançar de etapa sem cumprir o portão da anterior.

| Etapa | Entrega | Esforço | Depende de | Portão de saída |
|---|---|---|---|---|
| **0 — Fechar planejamento** | Fase 4 concluída; decisões abertas respondidas; ADRs das escolhas de `target-state.md` | S | usuário | Aprovação escrita do usuário |
| **A — Fundação** | Monorepo pnpm, `agents`, contrato IPC, SQLite+migrações, workspaces (FR-001), event log, cofre de segredos; **spikes**: build de `node-pty` no Windows, driver SQLite no Electron | M–L | 0 | AC-001.*, AC-008.1–3, spikes documentados com resultado real |
| **B — Canvas** | `CanvasEngine` (xyflow), pan/zoom/seleção/snap/grupos, nós e conexões `comm`/`ref`, undo agrupável, câmera, virtualização | L | A | AC-002.*; **portão de desempenho**: se AC-002.5 falhar, decidir canvas próprio (ADR) |
| **C — Agentes e terminais** | ProcessAdapter (PTY/ConPTY, Claude Code, Codex, shell/WSL), ProviderAdapter (1º: Anthropic/OpenAI/Ollama), cancel/timeout, reanexar após queda da UI | L | A, B | AC-003.*, AC-004.* |
| **D — Orquestração** | Grafo `dep`, scheduler, `ask`/`check`/lote/notas, `recruit`, limites e ciclos, aprovação humana | L | C | AC-005.*, AC-006.* |
| **E — QA autônomo** | Agente de QA, execução de testes, evidências, ciclo de correção com limites | M | D | AC-007.* |
| **F — Estabilização** | Backup/restore, quarentena, exportação/importação, desempenho, segurança (T-01…T-13), instalador Windows, docs de instalação | L | E | AC-008.*, AC-009.*, AC-015.*, relatório de testes de segurança |
| **G — Paridade opcional** | Andares/landing (FR-010), papéis/partituras (FR-011), rotinas (FR-013), atalhos (FR-012) | L–XL | F | A definir por prioridade do usuário |

## Riscos principais
| Risco | Probabilidade | Impacto | Mitigação |
|---|---|---|---|
| `node-pty` não compila/empacota no Windows | média | alto | Spike na Etapa A; alternativa: pacote com prebuilds ou ConPTY via addon próprio |
| xyflow não sustenta terminais+nós em escala | média | médio | Interface `CanvasEngine` e portão na Etapa B |
| Escopo do produto de referência é muito maior que o pedido | alta | alto | Não-objetivos explícitos em FR; aprovação por grupo |
| Fase 4 revelar código existente a preservar | média | médio | Reabrir `target-state.md` antes da Etapa A |
| CLI Swift do produto de referência não analisado | certa | baixo | Não é requisito; ponte própria; análise só com aprovação de motor nativo |
| Licença de dependência incompatível | baixa | médio | Auditoria automática (AC-015.2) |
| Calibração de AC-002.5 sem máquina de referência | média | médio | Definir máquina e metas na Etapa A |

## Critérios para autorizar a implementação
1. Fase 4 resolvida (repositório indicado **ou** confirmação de que as "duas IAs" são Claude Code + Codex no produto de referência).
2. Usuário aprova: Electron; xyflow com portão de desempenho; SQLite; não-objetivos.
3. Usuário aprova o modelo de ameaças e os riscos residuais.
4. Máquina e metas de desempenho definidas.
