/** Comandos de teste que valem no shell do sistema: PowerShell no Windows, sh no macOS e no Linux. */
export const WIN = process.platform === "win32";

/** Imprime `<prefix>-<resultado de uma conta>`, por exemplo emit("PONG", "40+2") -> PONG-42. */
export const emit = (prefix: string, expr: string): string => (WIN ? `Write-Output ('${prefix}-' + (${expr}))` : `echo ${prefix}-$((${expr}))`);

/** Espera `seconds` e imprime `<prefix>-<resultado>`: um agente que demora a terminar. */
export const sleepThenEmit = (seconds: number, prefix: string, expr: string): string =>
  WIN ? `Start-Sleep ${seconds}; '${prefix}-' + (${expr})` : `sleep ${seconds}; echo ${prefix}-$((${expr}))`;

export const sleepOnly = (seconds: number): string => (WIN ? `Start-Sleep ${seconds}` : `sleep ${seconds}`);
