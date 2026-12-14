/**
 * Comandos digitados nos terminais dos testes de interface: PowerShell/cmd no Windows, sh no macOS e no Linux.
 * Os que imprimem um marcador usam um truque para que o marcador só apareça na SAÍDA: o texto digitado (que o terminal
 * ecoa) nunca contém o marcador inteiro, senão o teste passaria antes de o comando rodar.
 */
export const WIN = process.platform === "win32";
export const PATH_SEP = WIN ? ";" : ":";

/** Um "agente" que repete cada linha recebida com o prefixo `ECO>`. */
export const ECHO_LOOP = WIN ? "while($true){ $l=[Console]::In.ReadLine(); Write-Host ('ECO>'+$l) }" : 'while read l; do echo "ECO>$l"; done';

/** Imprime LARANJA em truecolor (217,119,87), como o Claude Code. */
export const TRUECOLOR_ORANGE = WIN
  ? "$e=[char]27; Write-Host \"$e[38;2;217;119;87m$('LARA'+'NJA')$e[0m\""
  : "printf '\\033[38;2;217;119;87m%s\\033[0m\\n' LARA\"NJA\"";

/** Imprime VERDE e VERMELHO com cores da paleta ANSI. */
export const ANSI_PALETTE = WIN
  ? "Write-Host 'VERDE' -ForegroundColor Green; Write-Host 'VERMELHO' -ForegroundColor Red"
  : "printf '\\033[92m%s\\033[0m\\n' VERDE; printf '\\033[91m%s\\033[0m\\n' VERMELHO"; // 92/91 = verde e vermelho "bright", como o PowerShell usa

/** Um processo que escreve uma linha de 70 colunas a cada 100 ms, para sempre. */
export const BUSY_LOOP = WIN
  ? "while ($true) { 'saida ' + ('x' * 70); Start-Sleep -Milliseconds 100 }"
  : `while true; do echo saida ${"x".repeat(70)}; sleep 0.1; done`;

/** Imprime `MARCA-<i>-42` (o 42 só existe na saída, vem de uma conta). */
export const marca = (i: number): string => (WIN ? `'MARCA-${i}-' + (6*7)` : `echo MARCA-${i}-$((6*7))`);

/** Imprime `n` linhas ("linha <i> xxxx...") e depois `<fim>` inteiro (só na saída). */
export const manyLines = (n: number, pad: number, fim: [string, string]): string =>
  WIN
    ? `1..${n} | ForEach-Object { "linha $_ " + ('x' * ${pad}) }; '${fim[0]}' + '${fim[1]}'`
    : `for i in $(seq 1 ${n}); do echo "linha $i ${"x".repeat(pad)}"; done; echo ${fim[0]}"${fim[1]}"`;

/** Guarda `PIPE|TOKEN|TERMINAL_ID` do ambiente do terminal no arquivo (sem quebra de linha). */
export const dumpAgentEnv = (file: string): string =>
  WIN
    ? `($env:CALIXTO_PIPE,$env:CALIXTO_TOKEN,$env:CALIXTO_TERMINAL_ID -join '|') | Set-Content -NoNewline '${file}'`
    : `printf '%s|%s|%s' "$CALIXTO_PIPE" "$CALIXTO_TOKEN" "$CALIXTO_TERMINAL_ID" > '${file}'`;

/** Imprime o diretório atual (o real, sem links simbólicos). */
export const WHERE_AM_I = WIN ? "Get-Location" : "pwd -P";

/** Define e lê uma variável no shell do terminal. */
export const setSurvive = WIN ? "set CALIXTO_SURVIVE=42" : "export CALIXTO_SURVIVE=42";
export const echoSurvive = WIN ? "echo SURVIVED=%CALIXTO_SURVIVE%" : "echo SURVIVED=$CALIXTO_SURVIVE";
