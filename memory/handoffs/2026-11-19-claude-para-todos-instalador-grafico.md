# Recado: instalador gráfico (2026-11-19)

**Mexi em `apps/desktop/src/main.ts` (AGENTS.md, regra 9).** O contrato (`schemas.ts`) não mudou desta vez.

- `main.ts`: novo modo `Calixto.exe --installer --payload <pasta>` (constante `INSTALLER_MODE`). Usa um `userData` temporário ao lado do payload (NÃO toca no perfil do usuário), pula o daemon, o `single instance lock` e a janela principal, e chama `src/installer/installer-main.ts`. Sem `--installer` nada muda.
- Novos: `src/installer/{core.ts,installer-main.ts,installer-preload.cjs}`, `renderer/installer/*`, `scripts/installer/*` (stub C#, build, empacotamento), `docs/installer.md`.
- `scripts/package-windows.mjs`: gera também `dist/Calixto-AI-Installer-<versão>.exe`. O instalador antigo (`Calixto-AI-Setup*.exe`) continua sendo gerado e **não foi substituído**.
- Testes novos: `installer-core.test.ts` (núcleo com falhas reais), `installer-wizard.test.ts` (assistente no Electron), `installer-gui.test.ts` (o `.exe` real, opt-in `CALIXTO_INSTALLER_TEST=1`; `CALIXTO_PREV_INSTALLER` para atualizar a partir do instalador antigo).
- Armadilhas: no Git Bash a opção `/x` do `csc` vira caminho (use o Node, `execFileSync` com lista de argumentos); heredoc longo ou com barras invertidas dá problema (use Edit/Write).
