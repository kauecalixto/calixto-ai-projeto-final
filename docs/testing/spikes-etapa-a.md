# Spikes da Etapa A — resultados reais

Data: 2026-10-21. Máquina: Windows 11 Home 10.0.26300, Node 24.14.1, npm 11.12.1. Executados em pasta descartável fora do repositório; nada aqui é suposição.

| # | Pergunta | Procedimento | Resultado | Veredito |
|---|---|---|---|---|
| S-1 | `node-pty` instala e roda no Windows sem compilar? | `npm i node-pty` em pasta vazia; spawn de `cmd.exe` via ConPTY | Versão 1.1.0 instalou em ~2 s, com `prebuilds/win32-x64` (e `win32-arm64`, `darwin-*`). Saída `hello-pty` recebida. | **Passou.** Não depende do C++ do Visual Studio. |
| S-2 | `kill()` encerra o processo e a árvore? | `pty.spawn('cmd /c ping -n 60 …')`; contar `PING.EXE` antes/durante/depois do `kill()` | `{"before":0,"during":1,"after":0}`; `onExit` disparou (`exitCode -1073741510`, i.e. 0xC000013A) | **Passou** (nenhum órfão neste cenário). |
| S-2b | Ruído no `kill()` | Mesmo teste | O helper `conpty_console_list_agent.js` imprime `Error: AttachConsole failed` em stderr durante o `kill()`. Não derrubou o processo nem impediu o `onExit`. | **Ressalva:** tratar/filtrar stderr do helper; cobrir em AC-004.2 com cenários mais duros (árvore profunda, processo já morto, `kill` duplo). |
| S-3 | `node:sqlite` com WAL no Node 24? | `PRAGMA journal_mode=WAL`, criar tabela, `integrity_check` | `journal_mode: wal`, `integrity_check: ok`; emite `ExperimentalWarning: SQLite is an experimental feature` | **Passou**, com a ressalva de API experimental. |
| S-4 | O Node embutido no Electron suporta `node:sqlite`? | `npm i electron` (45.0.0) + `node install.js` (o `postinstall` não baixou o binário sozinho); `ELECTRON_RUN_AS_NODE=1 electron.exe` | `{"electron":"45.0.0","node":"24.22.0","sqlite":true}` | **Passou.** Dispensa `better-sqlite3`. |
| S-5 | `node-pty` funciona sob o runtime do Electron? | Mesmo modo `ELECTRON_RUN_AS_NODE=1`, spawn de `cmd /c echo` | `{"electron":"45.0.0","ok":true,"exit":0}` | **Passou** em modo Node-do-Electron. Não testado dentro de um processo Electron com janela. |

## Decisões que saem dos spikes
1. Driver SQLite = **`node:sqlite`** (ADR 0002 a registrar). Mitigação do risco "experimental": fixar versões de Electron/Node, esconder o driver atrás de uma porta de repositório e cobrir com os testes de migração e integridade.
2. `node-pty` sem build nativo local; empacotamento do instalador ainda precisa **verificar** que os `.node` entram no pacote (Etapa F).
3. O `postinstall` do Electron não executou em `npm i`; o pipeline de instalação deve rodar `electron/install.js` ou usar o mecanismo do gerenciador escolhido.

## Não verificado
- `node-pty` dentro de janela Electron real (processo principal ou utilitário).
- Kill de árvores profundas e de processos que ignoram sinais.
- Comportamento sob Windows Defender/antivírus corporativo.
