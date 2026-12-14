# 03 — Decisões

Texto completo, alternativas e consequências em `docs/adr/`. Aqui: o índice e o porquê em uma linha. **Antes de contrariar uma decisão, escreva um ADR novo** dizendo o que mudou.

| ADR | Decisão | Por quê |
|---|---|---|
| [0001](../docs/adr/0001-stack-inicial-e-aprovacoes.md) | Electron + React/TS, `@xyflow/react` atrás de uma interface `CanvasEngine` (com portão de desempenho), SQLite, pnpm; escopo e aprovações do usuário | Rust ausente na máquina; PTY/xterm maduros no ecossistema Node; reduzir risco do canvas |
| [0002](../docs/adr/0002-driver-sqlite-node-sqlite.md) | Driver `node:sqlite` (embutido) | Funciona dentro do Electron; sem binário nativo. Risco: API "experimental" (isolada em `core`) |
| [0003](../docs/adr/0003-segredos-dpapi-via-powershell.md) | Segredos: porta `Encryptor` + DPAPI via PowerShell; só texto cifrado no banco; fora de backups | O daemon não é Electron (sem `safeStorage`); sem addon nativo |
| [0004](../docs/adr/0004-electron-44-e-politica-de-versoes-recentes.md) | Electron **44.7.2** fixo; dependências diretas só com **≥ 7 dias** de publicação | O pnpm tentou liberar o Electron 45 de horas atrás em silêncio |
| [0005](../docs/adr/0005-agents-sob-o-node-do-electron.md) | `agents` roda sob o Node do Electron e **morre com o processo principal** (stdin fecha) | Sem Node instalado; sem processos órfãos |

## Decisões ainda sem ADR (registradas aqui; vale escrever ADR se mudarem)
- **`node-pty` sem scripts de instalação** (`allowBuilds: node-pty: false` em `pnpm-workspace.yaml`): o Windows usa binários pré-compilados; provado funcionando em Node 24 e Electron 44. Não ligue scripts de build sem motivo.
- **Terminal = shell completo do usuário, por desenho.** Só `cmd` e `powershell` por enum; **sem comando arbitrário vindo do renderer**; diretório inicial = pasta do usuário. Um shell não é sandbox: a proteção contra agentes destrutivos virá de **aprovação humana** (T-01), não de restringir o `cwd`.
- **Ambiente do shell é saneado** (`cleanEnv`): `ELECTRON_*`, `CALIXTO_*`, `NODE_OPTIONS` nunca chegam ao terminal.
- **Restauração de backup é offline** (função de biblioteca, banco fechado). Sem botão ainda.
- **Backups não levam segredos**: depois de restaurar, o usuário redigita as chaves de API.
- **Escrita de arquivo no repositório**: nada de `.env`; nenhum segredo no git.
- **O pipe do daemon é legível por todos** (ACL padrão do Node); a defesa é o token + "nunca enviar antes de autenticar" + limite de 16 conexões (`threat-model.md`, T-03).
- **Lista de ações do produto de referência fora de escopo**: ver `00-project.md`.

## Decisões que PRECISAM do usuário (abertas)
1. Pode-se relaxar a CSP (`style-src`) para o `xterm.js` funcionar? (ver `06-next.md`, tarefa 2)
2. Os grupos fora de escopo do produto de referência (PRs, remoto, portais, chat) continuam fora?
3. Máquina de referência e metas numéricas de desempenho do canvas (AC-002.5).
4. Confirmar de fato que as "duas IAs" são Claude Code + Codex.
