# Estado atual (Fase 0 e Fase 4)

Data: 2026-10-21. **Status: Fase 4 fechada por confirmação do usuário** (ver `docs/adr/0001-stack-inicial-e-aprovacoes.md`): as duas IAs são Claude Code e Codex no produto de referência; não há repositório a preservar. Não verificado por inspeção — o texto abaixo registra a busca feita antes da confirmação.

## Ambiente (FATO)
| Item | Valor |
|---|---|
| SO | Windows 11 Home 10.0.26300 |
| Node / npm / pnpm | 24.14.1 / 11.12.1 / 11.18.0 |
| Python | 3.12.10 |
| Git | 2.53.0 |
| Visual Studio (build de módulos nativos) | pasta `Microsoft Visual Studio\18` presente (componentes C++ **não verificados**) |
| WSL | disponível |
| Rust (`cargo`/`rustc`), Go | **ausentes** |
| CLIs de agentes no PATH | `claude` (`~/.local/bin`), `codex` (npm global) |
| Ausentes no PATH | `gemini`, `ollama` (existe `~/.ollama`; binário em `AppData\Local\Programs\Ollama`) |
| O produto de referência instalado | 0.25.2 em `AppData\Local\Programs\<produto de referência>` |
| Pastas de agentes/ferramentas no HOME | `.claude`, `.codex`, `.gemini`, `.lmstudio`, `.ollama`, `.opencode`, `.continue`, `.cline`, `.copilot`, `.specify`, `.hermes`, `.openclaude`, `.pi`, `.qodo` |

`C:\Users\kaues` **não** é repositório Git.

## Busca do projeto existente (FATO)
Busca somente leitura por SDKs de IA (`anthropic`, `openai`, `google-generativeai`, `ollama`, `@ai-sdk`) em `Desktop`, `Documents`, `source`, `Backup_Local`:

| Candidato | Resultado |
|---|---|
| `my-free-agents` | Proxy de terceiros "Claude Code ↔ NVIDIA NIM" (MIT, contribuidores externos; 4 engines Python/Go/Rust/C++). Um provedor de entrada e um de saída; **não** é uma plataforma de duas IAs cooperando. Não identificado como o projeto do usuário. |
| `LTX-2`, `ComfyUI`, `MoneyPrinterTurbo` | Ferramentas de vídeo/ML; referências a SDKs de IA incidentais. Fora de escopo. |
| `Calixto_Private`, `Calixto_3d_project`, `calixto3d-agent-onboarding` | Não apareceram na busca por SDKs de IA; **não** inspecionados em profundidade. |

Arquivos de credenciais (`.fcc/.env`, `.env*`) **não foram abertos**.

## Hipótese (NÃO confirmada)
"Duas IAs conectadas e trabalhando em conjunto" pode ser **Claude Code e Codex rodando como agentes no próprio produto de referência** (ambos instalados; o produto de referência instalado). Se for isso, **não há repositório de código a preservar**: a integração a preservar seria o *fluxo de trabalho* (dois agentes conectados trocando `ask`/notas), e o Calixto AI precisa reproduzi-lo com paridade (ver `docs/spec/functional-requirements.md`, FR-003 e FR-006).

## O que é necessário para fechar a Fase 4
1. O usuário indicar o caminho do repositório, **ou** confirmar que as duas IAs são Claude Code + Codex no produto de referência (ou outro par).
2. Se houver repositório: inventário de agentes, comunicação, testes e módulos reutilizáveis; comparar com o material arquivado fora do repositório.

## Testes de linha de base
Não há suíte do projeto existente para executar. O repositório novo (`calixto-ai`) contém apenas documentação.

## Componentes a preservar
Nenhum identificado. Decisão adiada até a Fase 4.
