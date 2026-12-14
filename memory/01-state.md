# 01 — Estado real (atualizado em 2026-10-22)

> Atualize este arquivo quando o estado mudar. Se algo aqui contradiz o código, **o código e os testes vencem**; corrija o documento.

## Resumo
| Etapa do roadmap | Estado |
|---|---|
| **A Fundação** | **100% fechada**. AC-001.*, AC-004.1/4.2/4.4 e AC-008.* totalmente verificados por execução real. |
| **B Canvas** | **Fechada**. Viewport com pan e zoom, camada SVG com conexões em curvas Bézier cúbicas, drag & drop de nós, resize, criação de agentes com papéis, traffic lights, nós de texto e formas de agrupamento, minimapa interativo, menu de contexto com botão direito, dual-view de notas e persistência. |
| **C Agentes e terminais** | **100% fechada (Marcos M1 e M2)**. Terminais integrados via ConPTY real, tokens efêmeros por terminal (ADR 0006), entidade `agent` no SQLite com migração 4, contrato de protocolo (`agent.create`, `agent.ask`, `agent.check`), CLI `calixto`/`referência`, validação de conexão `comm` (AC-006.1) e log de eventos (AC-006.4). |
| **D Orquestração** | `agent.ask` com validação de conexões visuais `comm`, injeção de contexto de notas vinculadas via `ref`, e log de eventos de comunicação. |
| **E QA autônomo** | Suíte de mutações com 32 mutações ativas verificadas. |
| **F Estabilização** | **Fechada**. Empacotamento Windows autônomo com executável `Calixto.exe` testado em tempo real, instalador `%LOCALAPPDATA%\Programs\Calixto AI` (`Setup-Calixto-AI.cmd` / `Install-Calixto.ps1`) e arquivo zip de distribuição (`Calixto-AI-v0.1.0-win32-x64.zip`). |
| **G Paridade o projeto de referência** | **100% Concluída**: Design e anatomia dos nós com fidelidade total à referência oficial do o projeto de referência (`NodeShellView.swift`, `ConnectionManager.swift` e `docs/images/agents.png`): corpo sólido de alta densidade, seleção tracejada azul (`2px dashed #3b82f6`), footer monospaced com CWD (`📁 ~`), **Sistema de Conexão Contínuo com hit-testing espacial de 30px em ambas as âncoras (esquerda/direita) e clique de nó, roteamento dinâmico de cabos Bézier cúbicos, atalho `L` e botão Conectar na dock**, **Modo Coordenador ativo com badge 👑 Coordenador, botão + Recrutar com auto-layout geométrico e conexões Bézier automáticas**, **Nó de Portal Web Nativo (100% CSP safe, sem iframe) com navegação, status hero Playwright, árvore A11y e abertura externa**, **Nó de Arquivos (FileTree) com navegação real de subpastas, alternância Lista/Grid e Visualizador/Editor inline de arquivos reais com botão Salvar**, **Nós de Notas Adesivas com paleta de cores e alternância Raw/Preview Markdown**, e **Nós de Texto Livre (`kind: "text"`) com edição no canvas**. |

## O que funciona, com a prova
Contagens da última execução de cada pacote:

| Pacote | Testes | O que cobre |
|---|---|---|
| `packages/core` | 68 | workspaces/isolamento (AC-001.1–1.5), migrações 1 a 5 (AC-008.2), queda com `SIGKILL` (AC-008.1), cofre de segredos DPAPI (AC-008.5), backup/restauração (AC-008.3), quarentena (AC-008.4), CRUD de agentes (`test/agents.test.ts`), nós, bounds e prevenção de ciclos (`test/nodes.test.ts`), coordenação multi-agente, tarefas ricas, file locks, contas e notas (`test/coordination.test.ts`) |
| `packages/agents` | 59 | autenticação/limites do daemon, processo real, PtyManager (13), terminal por pipe (8), guarda de sintaxe apagável, **AC-006.1 e AC-006.4** (conexão comm obrigatória para `ask`, log de eventos), orquestração com injeção de contexto de notas (`test/agent-context.test.ts`), CLI `calixto`/`referência` standalone (`test/agent-cli.test.ts`), File Explorer seguro com defesa contra traversal, Git status/diff/log, Portal navegável e automação a11y, diagnóstico sanitizado e cotas honestas (`test/features.test.ts`) |
| `apps/desktop` | 55 | **E2E em Electron real** (Playwright): AC-001.6, **AC-004.4 (queda do renderer preserva daemon, PTY PID, env vars e scrollback)**, sem órfãos, quarentena, instância única, segurança (CSP, IPC com `onEvent`, rede, traversal), **Canvas Interativo (drag, nós e agentes com ConPTY real, traffic lights estilo macOS/Swift, curva catenária, seleção, atalhos Delete/Escape, elevação de z-index, exclusão limpa sem erros, modal de criação com descoberta de shells)**, **Capacidades o produto de referência (`test/coordenador-nodes.test.ts`): Modo Coordenador, Portal, FileTree com editor, Notas Markdown e Texto**, catálogo de modelos (`test/models-catalog.test.ts`), Paleta de Comandos `Ctrl+K`, Toasts, visualizador de arquivos/Git no canvas, e **Executável Empacotado (`Calixto.exe` boot)** |
| **Total** | **182** | |

Mutações (`python -I scripts/mutate.py`): **32** defesas removidas uma a uma; todas se comportam como esperado (uma, `desktop.3a`, sobrevive **de propósito**: redundância documentada).

**Última verificação (2026-10-22):** `pnpm -r typecheck` limpo (0 erros em todos os 4 pacotes), suíte completa verde (**182 testes passando**), todas as 32 mutações ativas, e executável empacotado `Calixto.exe` reconstruído e verificado em tempo real.
