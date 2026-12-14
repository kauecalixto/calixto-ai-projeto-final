/** Compila o executável nativo do instalador (SetupStub.cs) com o csc.exe do Windows. Devolve o caminho do .exe. */
export function buildStub(options: { outFile: string; fileVersion?: string; productVersion?: string }): string;
