# ADR 0007 — Calixto Language Engine (CLE): idioma da interface, tradução de instruções e controle de tokens

Data: 2026-11-18. Status: **aceito**.

## Contexto
O Calixto AI tinha a interface toda em português escrito direto no HTML e no `app.js`, sem nenhuma internacionalização (fato observado: só `toLocaleString("pt-BR")` nos números). Os agentes recebem texto por um único ponto programático, `agent.ask` (`finalPrompt` → `pty.deliverPrompt`), e a resposta volta por `waitForAnswer`. O que o usuário digita direto no terminal de um agente vai por `terminal.write`, tecla a tecla.

## Decisão
1. **Pacote independente `@calixto/language`** (TypeScript, não Python: o projeto inteiro é TypeScript e o daemon roda com *type stripping*). Sem dependência de rede nem de LLM; os provedores são plugáveis.
2. **Proteger, traduzir, validar.** Código, comandos, caminhos, URLs, JSON/YAML, SQL, stack traces, mensagens de erro, regex, identificadores, flags, variáveis de ambiente, e-mails, UUIDs e **segredos** saem do texto, viram marcadores `⟦n⟧` e voltam byte a byte. O provedor só vê prosa e marcadores. Se um marcador se perde, duplica ou é inventado, ou se o glossário é violado, ou o tamanho é suspeito, **usa-se o texto original**.
3. **O original nunca é alterado.** A tarefa registra o pedido original; o resultado traz `sentToAgent` e `replyOriginal`.
4. **Desligado por padrão.** Tradução e otimização só valem depois de o usuário ligar; sem configuração nada muda.
5. **Privacidade.** Ordem de preferência: tabela de frases → local → externo. Provedor externo só com autorização explícita; "projeto privado" o bloqueia mesmo autorizado; um provedor marcado como `local` só aceita endereço de loopback. A lista do glossário **não** é enviada ao provedor. Métricas e logs não guardam texto.
6. **Falha nunca trava o terminal.** O motor não lança: qualquer erro devolve o original com o motivo (`no-provider`, `markers-lost`, `glossary-violated`, `length-suspicious`, `engine-error`).
7. **Tokens sem presunção.** A estimativa é heurística (rotulada `heuristic`) e usa o tokenizador do modelo quando um é registrado (`registerTokenizer`). Não se presume que traduzir para inglês economiza: o relatório mostra delta negativo quando for o caso, e os tokens gastos só para traduzir ficam separados. A compressão é conservadora: parágrafo idêntico repetido, frase repetida em sequência e cortesia solta; roda sobre o texto já protegido e nunca toca requisito, restrição ou regra de segurança.
8. **Três idiomas independentes:** interface, usuário e agente (padrão e por agente; `original` = não traduzir; shells nunca são traduzidos por padrão).
9. **Interface:** o texto em português do HTML é a chave de um catálogo (`renderer/locales.js`); `renderer/i18n.js` troca textos e atributos (`title`, `placeholder`, `aria-label`), com fallback idioma → inglês → português, observador para o que o app monta depois e guarda o original para sempre voltar ao português. Idioma novo entra por `CalixtoI18n.register(...)`. Enquanto o idioma for o português, o observador não faz nada.
10. **Persistência:** configurações em tabela própria (migração 9); a preferência da interface também fica no `localStorage` para não piscar ao abrir.

## Alternativas consideradas
- **Módulo Python** (como sugerido): exigiria um segundo runtime no app empacotado.
- **Marcar cada elemento com `data-i18n`:** cobertura mais lenta, 7 mil linhas de JS para tocar; o modelo "texto-fonte como chave" cobre o HTML estático de uma vez.
- **Traduzir o que o usuário digita no terminal do agente:** impossível sem um campo de composição de mensagem (o terminal recebe teclas, não frases). Fica como limitação.
- **Biblioteca de i18n (i18next etc.):** o renderer não tem bundler nem framework; seria dependência nova só para trocar textos.

## Consequências
- `agent.ask` ganhou o campo opcional `language` e há quatro métodos novos (`language.settings.get/set`, `language.metrics`, `language.preview`). O empacotamento precisa listar `packages/language` (já listado em `scripts/stage-app.mjs`).
- **Limites conhecidos:** a cobertura da interface é parcial (HTML estático ≈ 54% dos textos de linguagem humana; mensagens montadas em JavaScript ainda em português); só `agent.ask` é traduzido (não `task send --async` nem o aviso de relatório do agente); a chave de um serviço externo vem só da variável `CALIXTO_LANGUAGE_API_KEY`; a qualidade da tradução depende do modelo do usuário e não foi medida.
