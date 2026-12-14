# ADR 0001 — Stack inicial e registro de aprovações

Data: 2026-10-21. Status: **aceito** (aprovação do usuário por resposta "Sim" ao relatório de planejamento).

## Aprovações registradas
| Item | Interpretação adotada |
|---|---|
| Fase 4 | As "duas IAs conectadas" são **Claude Code e Codex rodando no produto de referência**. Não há repositório existente a preservar; preservar o *fluxo* (dois agentes conectados cooperando) via FR-003/FR-006. **Premissa A1 fechada por confirmação do usuário** (não verificada por inspeção). |
| Pilha | Electron, @xyflow/react atrás de `CanvasEngine` com portão de desempenho, SQLite, pnpm workspaces. |
| Não-objetivos | PRs/hosts git, acesso remoto, portais, assistente on-device e face de chat ficam fora até nova aprovação. |
| Modelo de ameaças | Aprovado, incluindo riscos residuais. |
| Máquina e metas de desempenho | **Não informadas.** Padrão adotado: esta máquina (Windows 11, Node 24) como referência; metas de AC-002.5 calibradas e registradas na Etapa A. |

## Decisões
1. **Electron** em vez de Tauri — Rust ausente na máquina; PTY e xterm.js maduros no ecossistema Node.
2. **@xyflow/react** como primeira `CanvasEngine`; trocar por engine própria se AC-002.5 falhar (ADR futuro).
3. **SQLite (WAL)** em vez de JSON atômico — transações e migrações. Driver: `node:sqlite` se o Node do Electron escolhido o suportar; senão `better-sqlite3`. Verificar na Etapa A.
4. **agents** como processo separado, com PTYs fora da UI.
5. **pnpm workspaces** e **Vitest**.

## Alternativas consideradas
Tauri (Rust ausente), canvas próprio desde o início (prazo), JSON atômico por arquivo (sem transações), PTYs no main do Electron (morrem com a UI).

## Consequências
- Se o par de IAs for outro, rever FR-003 (adaptadores iniciais) — baixo custo.
- Metas de desempenho dependem de calibração; AC-002.5 permanece **não verificado** até a Etapa B.
