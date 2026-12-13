---
name: diario-e-recado
description: Registra o que foi feito no diário do projeto e deixa um recado quando o contrato (protocolo, preload, main) muda. Use ao terminar qualquer entrega relevante.
---

# Diário e recados

1. **Diário:** acrescente uma entrada numerada ao fim de `memory/07-journal.md`: `(N) AAAA-MM-DD — **título.**` Separe fato observado, hipótese e decisão. Termine sempre com **Não verificado:** e o que ficou de fora. Nunca marque como feito o que não foi executado.
2. **Estado:** se o estado do projeto mudou, atualize `memory/01-state.md`.
3. **Contrato:** se mudou `packages/protocol/src/schemas.ts`, `apps/desktop/src/preload.cjs` ou `apps/desktop/src/main.ts`, crie `memory/handoffs/AAAA-MM-DD-<de>-para-<para>-<assunto>.md` a partir de `memory/handoffs/TEMPLATE.md`.
4. Antes de publicar qualquer coisa, procure nomes de outros produtos (regra do dono: só aparece Calixto AI).
