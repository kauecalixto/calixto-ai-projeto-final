# Recado: claude → todos — Calixto AI para macOS e Linux (mudança em main.ts e no empacotamento)

- **Data / autor:** 2026-10-28, claude
- **Estado do repositório quando escrevi:** branch `main`, árvore com alterações não commitadas.

## O que acabei de mudar que afeta você
O app passou a ter suporte a macOS e Linux no código (nada muda no Windows). Mexi em `apps/desktop/src/main.ts` (menu mínimo só no macOS) e **não** mexi no contrato `packages/protocol/src/schemas.ts`.

## Contexto mínimo
- Terminais: `shellCommand()` em `packages/agents/src/pty/manager.ts` agora escolhe o shell por sistema. No macOS/Linux os valores `cmd` e `powershell` do contrato significam "shell padrão do sistema" (`$SHELL`, ou zsh no macOS e bash no Linux); `wsl` só vale no Windows. Por isso o enum `SHELLS` não mudou.
- Cofre de segredos: `packages/core/src/keyring.ts` (AES-256-GCM + chave-mestra no Keychain do macOS / libsecret no Linux / arquivo 0600 como reserva). Windows continua com DPAPI.
- CLI: `scripts/agent-tools/calixto` (sh) é o equivalente de `calixto.cmd`; `PATH` usa `:` fora do Windows.
- Empacotamento: `scripts/stage-app.mjs` (parte comum, extraída de `package-windows.mjs`; a saída ficou idêntica nos arquivos que não mudei), `scripts/package-unix.mjs` (.app/.dmg e .tar.gz), `.github/workflows/build.yml` (Windows + macOS + Linux).

## Critério de pronto
`pnpm -r typecheck` limpo; `packages/core` (keyring.test.ts) e `packages/agents` (platform.test.ts) verdes; o workflow `build` verde nos três sistemas.

## O que NÃO foi verificado
Tudo que roda no macOS e no Linux de verdade: o Keychain/`secret-tool`, o PTY, o `.app`/`.dmg`, o `.tar.gz` e o workflow do GitHub. Só os trechos que independem do sistema foram testados no Windows (com execuções simuladas).

## Arquivos que vou tocar
`packages/agents/src/pty/*`, `packages/core/src/keyring.ts`, `apps/desktop/src/main.ts` (só o bloco do menu), `scripts/*`.
