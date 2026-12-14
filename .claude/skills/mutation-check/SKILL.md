---
name: mutation-check
description: Prova que um teste de segurança ou de limite consegue falhar, removendo a defesa e exigindo que algum teste quebre. Use depois de escrever ou alterar qualquer defesa (limite de turnos, confinamento de caminho, máscara de segredo, embrulho de dado não confiável).
---

# Mutation check do Calixto AI

Regra do projeto (`AGENTS.md`, item 3): teste de segurança que nunca falha não prova nada.

1. Escreva a defesa e o teste. Rode o teste e veja passar.
2. Acrescente uma entrada na lista `M` de `scripts/mutate.py`: `(id, pacote, [(arquivo, trecho original, trecho mutado)], arquivo de teste, "kill" | "survive")`. O trecho original precisa aparecer exatamente 1 vez no arquivo.
3. Rode só as suas: `python -I scripts/mutate.py loop` (o argumento é o prefixo do id).
4. Resultado esperado: toda mutação `kill` termina "killed" com o nome do teste que a pegou. Se uma `kill` SOBREVIVER, o teste não protege nada: conserte o teste, não a mutação.
5. Use `"survive"` só quando a defesa é redundante de propósito (outra camada ainda segura). Escreva no id por que ela é redundante.
6. O script restaura o arquivo original sempre; confira com `git status` que só mudou o que você queria.

Rode a lista inteira antes de dar algo como pronto: `python -I scripts/mutate.py`. Saída com "UNEXPECTED" = falha.
