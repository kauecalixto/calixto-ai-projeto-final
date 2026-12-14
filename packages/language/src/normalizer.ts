/**
 * Normalização do TEXTO PROTEGIDO (os trechos técnicos já saíram, então espaços de código nunca são tocados).
 * Padroniza espaços e quebras de linha; não troca palavras.
 */
export function normalizeProse(text: string): string {
  return String(text ?? "")
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .replace(/[  -   　]/g, " ")
    .replace(/[​‌‍﻿]/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/(\S)[ \t]{2,}(?=\S)/g, "$1 ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
