# Opções de Migração e Arquitetura: Swift vs. Tauri+Rust vs. Electron+Node

**Data:** 2026-10-21  
**Objetivo:** Avaliar a melhor estratégia para o Calixto AI no Windows.  

---

## 1. As Três Alternativas Analisadas

### Opção A: Portar o `o projeto de referência` mantendo Swift no Windows
Tentar compilar e adaptar a base de código Swift existente para rodar no Windows.

* **Viabilidade Técnica:** **Extremamente Baixa**.
  * Embora o compilador Swift oficial exista para Windows (`swift.org`), **SwiftUI e AppKit NÃO existem no Windows**.
  * Toda a camada de UI precisaria ser reescrita usando *Swift-WinRT* ou bindings experimentais de C++ / WinUI 3, que são imaturos, instáveis e possuem pouquíssima documentação.
  * O `SwiftTerm` teria de ser substituído por uma implementação de ConPTY em Swift do zero.
  * O WebKit (`WKWebView`) teria de ser trocado por bindings Swift para WebView2.
* **Impacto de Licença:** Força o projeto inteiro a ser **GPL-3.0**.
* **Esforço Estimado:** 12 a 18 meses de engenharia de baixo nível.
* **Veredito:** **Inviável**.

---

### Opção B: Reimplementar com Tauri + React + Rust
Substituir o backend por um processo em Rust (Tauri 2.0) e a interface em React / TypeScript com WebView2.

* **Viabilidade Técnica:** **Alta**.
  * **Tauri 2.0:** Suporta Windows nativamente via WebView2 (motor Edge Chromium).
  * **Rust para PTY e IPC:** `portable-pty` em Rust lida perfeitamente com Windows ConPTY; Named Pipes e SQLite (`rusqlite`) são ultrarrápidos e seguros.
  * **Frontend Web:** Canvas infinito em React (SVG, Canvas2D ou WebGL/PixiJS) com pan, zoom e nós modulares.
* **Vantagens:**
  * Binário leve (~15 MB sem runtime embutido).
  * Baixo consumo de memória inicial.
  * Excelente segurança de memória no backend em Rust.
* **Desvantagens:**
  * Requer reescrever toda a camada de comunicação e testes já prontos em TypeScript.
  * A manipulação de streaming intenso de terminal PTY via ponte IPC Tauri (Webview2 message passing) pode apresentar gargalos de serialização se não for cuidadosamente desenhada com canais de dados binários.
* **Impacto de Licença:** 100% limpo (MIT / Apache 2.0 ou proprietário), Clean-Room.
* **Esforço Estimado:** 4 a 6 meses.

---

### Opção C: Reimplementar com Electron 44 + React + TypeScript + Node 24 (Arquitetura Atual do Calixto)
A arquitetura que estamos desenvolvendo ativamente no repositório:
* Backend em daemon isolado (`@calixto/agents`) em Node 24.
* IPC por Windows Named Pipe autenticado com tokens efêmeros por terminal.
* SQLite nativo com WAL mode (`@calixto/core`).
* ConPTY real via `node-pty`.
* Interface no Electron com sandboxing rigoroso, CSP estrita e isolamento total de rede.

* **Viabilidade Técnica:** **Imediata (já em execução e 100% validada)**.
  * O próprio produto de referência oficial para Windows utiliza **Electron + node-pty** (conforme comprovado pela análise REA em `resources/app.asar` e `o produto de referência` com fuses inspecionados).
  * Todo o streaming ConPTY, mitigação de crash do renderer (AC-004.4) e banco ACID já estão **testados e funcionando com 147 testes verdes**.
* **Vantagens:**
  * Velocidade máxima de entrega e paridade com o comportamento do produto de referência.
  * Compartilhamento de tipos TypeScript entre frontend, daemon, CLI e testes.
  * Sem complexidade de bridging entre C/Rust e Webview para ConPTY.
* **Impacto de Licença:** 100% limpo, Clean-Room independente.
* **Esforço Estimado:** 2 a 4 semanas para conclusão dos marcos restantes (Canvas e Adaptadores de IA).

---

## 2. Tabela Comparativa de Decisão

| Critério | Opção A: Swift no Windows | Opção B: Tauri + Rust | Opção C: Electron + Node 24 (Atual) |
|---|---|---|---|
| **Compatibilidade Windows** | Péssima (sem SwiftUI/AppKit) | Excelente (WebView2) | Nativa e comprovada (ConPTY) |
| **Desempenho do Canvas** | Desconhecido (WinUI experimental) | Excelente (WebGL/Canvas) | Excelente (WebGL/Canvas) |
| **Desempenho de PTY / Terminais** | Risco alto (sem ConPTY em Swift) | Muito bom (`portable-pty`) | Excelente (`node-pty` conpty v1.1.0) |
| **Consumo de Memória (RAM)** | Médio | Baixo (~80 MB) | Médio (~180-250 MB) |
| **Tempo até entrega** | Inviável (>12 meses) | Longo (4-6 meses) | **Rápido (2-4 semanas)** |
| **Risco de Licença (GPL-3.0)** | Alto (código herdado) | **Zero (Clean-Room)** | **Zero (Clean-Room)** |
| **Manutenibilidade** | Péssima | Boa (se equipe souber Rust) | **Excelente (TypeScript unificado)** |

---

## 3. Recomendação Estratégica

1. **Descartar imediatamente a Opção A (Swift no Windows):** Portar Swift para Windows com foco em GUI de canvas é uma armadilha tecnológica devido à ausência do ecossistema SwiftUI/AppKit fora da Apple.
2. **Adotar a Opção C como via primária de entrega:** O projeto Calixto já superou os maiores desafios técnicos de infraestrutura no Windows (ConPTY real, Named Pipe resiliente, recuperação de crash sem perda de processos ou scrollback, SQLite com WAL e cofre DPAPI).
3. **Manter o design desacoplado para permitir Tauri no futuro:** Manter a API do daemon em Named Pipes e o protocolo `@calixto/protocol` agnóstico permite que a UI em React ou o daemon possam ser migrados para Rust/Tauri posteriormente sem reescrever as regras de negócio ou contratos de agentes.
