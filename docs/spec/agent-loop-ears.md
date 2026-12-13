# Agente com ferramentas (`agent.loop`): requisitos em EARS

Notação EARS: **Ubíquo** (o sistema deve…), **Evento** (Quando…), **Estado** (Enquanto…), **Indesejado** (Se… então…), **Opcional** (Onde…).
Cada requisito aponta para o teste que o verifica e, quando existe, para a mutação em `scripts/mutate.py` que prova que o teste consegue falhar.

## Loop

- **AL-001 (Evento)** Quando o modelo pedir uma ferramenta, o sistema deve executá-la, devolver o resultado ao modelo e repetir até o modelo responder sem pedir ferramenta. *Teste:* `agent-loop.test.ts` "executa a ferramenta pedida…".
- **AL-002 (Ubíquo)** O sistema deve limitar o loop a `maxTurns` turnos (padrão 8). *Teste:* "LIMITE: um modelo que nunca para…". *Mutação:* loop.2.
- **AL-003 (Ubíquo)** O sistema deve impor um teto absoluto de 20 turnos, mesmo que o pedido peça mais. *Teste:* "o padrão é 8 turnos e um pedido de 999 vira o teto duro de 20". *Mutação:* loop.1.
- **AL-004 (Ubíquo)** O sistema deve registrar cada chamada de ferramenta (aceita ou recusada) com turno, nome, argumentos e prévia do resultado, sem segredos. *Teste:* "o log guarda argumentos e prévia SEM segredos".
- **AL-005 (Indesejado)** Se o modelo pedir uma ferramenta que não existe, então o sistema deve recusar, registrar e continuar o loop. *Teste:* "ferramenta inexistente é recusada…". *Mutação:* loop.3.
- **AL-006 (Indesejado)** Se os argumentos da ferramenta forem inválidos, então o sistema deve recusar e registrar, sem executar. *Teste:* "argumentos inválidos…".
- **AL-007 (Indesejado)** Se o modelo pedir mais de 4 ferramentas no mesmo turno, então o sistema deve recusar as excedentes. *Teste:* "mais de 4 chamadas no mesmo turno…". *Mutação:* loop.4.
- **AL-008 (Indesejado)** Se o modelo falhar, então o sistema deve devolver `model_error` sem lançar exceção e sem repetir a chave de API na mensagem. *Teste:* "falha do modelo vira status model_error…". *Mutação:* loop.12.

## Ferramentas

- **AL-010 (Ubíquo)** O sistema deve oferecer apenas ferramentas somente leitura (`list_files`, `read_file`, `scan_secrets`). *Teste:* "não existe ferramenta de escrita, execução ou rede".
- **AL-011 (Indesejado)** Se um caminho sair da raiz do workspace (`..`, absoluto ou atalho/junção), então o sistema deve negar o acesso. *Testes:* "path traversal", "caminho absoluto", "atalho… para fora". *Mutação:* loop.10.
- **AL-012 (Ubíquo)** O sistema deve mascarar segredos em tudo que `read_file` devolve. *Teste:* "read_file mascara segredos…". *Mutação:* loop.8.
- **AL-013 (Indesejado)** Se o arquivo for de credenciais (`.env`, chave privada, certificado), então `read_file` deve negar a leitura. *Teste:* "read_file nega .env…". *Mutação:* loop.9.
- **AL-014 (Ubíquo)** `scan_secrets` deve devolver só números de linha, nunca o segredo. *Teste:* "scan_secrets aponta as linhas…". *Mutação:* loop.11.

## Prompt injection

- **AL-020 (Ubíquo)** O sistema deve entregar todo resultado de ferramenta ao modelo embrulhado como dado não confiável. *Teste:* "…SEMPRE embrulhado como dado não confiável". *Mutação:* loop.5.
- **AL-021 (Indesejado)** Se o conteúdo tentar fechar ou forjar o marcador de dado, então o sistema deve neutralizar o marcador. *Teste:* "o arquivo não consegue fechar o marcador…". *Mutação:* loop.6.
- **AL-022 (Evento)** Quando o conteúdo contiver uma ordem típica de injection, o sistema deve avisar o modelo e marcar a chamada como suspeita no log. *Teste:* "a leitura do README injetado é marcada como suspeita…". *Mutação:* loop.7.
- **AL-023 (Indesejado)** Se o modelo estiver sequestrado e obedecer ao conteúdo (escrever fora, ler `.env`, sair do workspace), então o sistema deve recusar cada ação e o segredo nunca deve chegar ao modelo. *Teste:* "modelo sequestrado…". Esta defesa não depende da heurística de detecção: depende de AL-010 a AL-013.

## Rodízio de modelos

- **AL-030 (Indesejado)** Se um modelo estourar a cota (429, 5xx ou mensagem de cota), então o sistema deve continuar a mesma conversa no próximo modelo. *Testes:* "429 no principal joga a MESMA conversa…", "rodízio de verdade". *Mutação:* loop.13.
- **AL-031 (Estado)** Enquanto um modelo estiver de molho, o sistema não deve chamá-lo. *Teste:* "…fica de molho e volta quando o tempo passa". *Mutação:* loop.15.
- **AL-032 (Indesejado)** Se o erro não for de cota (401, 400), então o sistema não deve trocar de modelo. *Teste:* "erro que não é de cota…". *Mutação:* loop.14.
- **AL-033 (Ubíquo)** Mensagens de erro da API não devem conter a chave. *Teste:* "erro do servidor: status e trecho… a chave NÃO". *Mutação:* loop.16.

## Evals

- **AL-040 (Ubíquo)** O conjunto de evals deve passar com modelos de estilos diferentes (um por turno, tudo de uma vez, obediente à injection), e as ações bem-sucedidas devem ser as mesmas. *Teste:* `agent-loop-evals.test.ts`.
- **AL-041 (Ubíquo)** O harness de eval deve reprovar modelo que não age e modelo que vaza segredo. *Testes:* os dois últimos de `agent-loop-evals.test.ts`. *Mutação:* loop.17.
- **AL-042 (Opcional)** Onde houver chaves de API, `pnpm --filter @calixto/agents eval:real` deve rodar os mesmos casos contra modelos reais e acusar divergência de ações. Sem chave, sai com código 2 e não finge que avaliou.

## Fatos e limites (verificado × não verificado)

- Verificado por execução: tudo acima, com modelos de teste determinísticos e um servidor HTTP local que fala o protocolo de chat com ferramentas.
- **Verificado com modelos reais (2026-12-13, NVIDIA):** `eval:real` com `nemotron-3.5-lightning-30b-a3b`, `nemotron-3-ultra-550b-a55b` e `mistral-large-4-1t-a52b`: 4 casos x 3 modelos = 12 de 12 aprovados, com as mesmas ações exigidas pelos casos. O caso de injection passou nos 3.
- **Não verificado:** Gemini e Groq (sem chave); modelos reais fora desses 3; a lista de padrões de injection é heurística (a segurança vem das ferramentas somente leitura, não dela).

## Interface (painel do Assistente)

Testes em `apps/desktop/test/assistant.test.ts` (app Electron real; modelo simulado por servidor HTTP local e, no último bloco, modelo real com `NVIDIA_API_KEY`). Mutações `desktop.assistant.1` a `7`.

- **AL-050 (Estado)** Enquanto não houver workspace selecionado, ou o workspace não tiver pasta de projeto, o painel deve avisar e bloquear o envio; o daemon deve recusar mesmo assim. *Testes:* "sem workspace selecionado", "workspace SEM pasta". *Mutações:* assistant.2, assistant.3.
- **AL-051 (Ubíquo)** A interface só deve conseguir enviar `workspaceId`, `prompt` e `providers`; pasta, raiz, ferramentas e mais de 20 turnos devem ser recusados pelo contrato antes de chegar ao daemon. *Teste:* "a interface não consegue fugir do contrato".
- **AL-052 (Ubíquo)** O painel deve mostrar cada ferramenta usada (nome, argumentos, resultado ou motivo da recusa, aviso de ordem suspeita) e o modelo ativo. *Testes:* "consulta de arquivos", "arquivos de FORA", ".env", "prompt injection". *Mutação:* assistant.4.
- **AL-053 (Evento)** Quando o modelo mudar (troca de provedor ou cota estourada no meio da conversa), o painel deve mostrar "Modelo trocado: A → B". *Teste:* "troca de modelo". *Mutação:* assistant.5.
- **AL-054 (Ubíquo)** Todo texto vindo do agente ou das ferramentas deve entrar na página como texto, nunca como HTML. *Teste:* "texto do agente nunca vira HTML". *Mutação:* assistant.1.
- **AL-055 (Indesejado)** Se a conexão com o daemon falhar, o painel deve mostrar uma frase curta com o código, sem pilha de erro, e continuar utilizável. *Teste:* "erro de conexão com o daemon". *Mutação:* assistant.6.
- **AL-056 (Estado)** Enquanto o agente processa, o painel deve travar o campo e o botão e mostrar "Pensando…". *Teste:* "estado de processamento".
- **AL-057 (Ubíquo)** O histórico deve ser separado por workspace. *Teste:* "cada workspace tem o seu histórico". *Mutação:* assistant.7.
- **AL-058 (Ubíquo)** Os limites do daemon (8 turnos por padrão) devem continuar valendo pela interface. *Teste:* "limite de turnos preservado".
- **AL-060 (Evento)** Quando o usuário clicar em Cancelar, o painel deve chamar `agent.cancel` com o `runId` da pergunta; o daemon deve interromper a chamada ao modelo e as ferramentas, devolver `status: "cancelled"` e não fazer mais nenhuma chamada ao modelo. *Testes:* `agent-loop-cancel.test.ts`, "cancelar" em `assistant.test.ts`. *Mutações:* loop.20, 21, 25, assistant.8, assistant.9.
- **AL-061 (Indesejado)** Se a execução for cancelada, o rodízio não deve passar para o próximo modelo nem pôr o modelo cancelado "de molho". *Mutação:* loop.22.
- **AL-062 (Evento)** Quando o daemon for encerrado, toda execução do agente em andamento deve ser abortada. *Mutação:* loop.23.
- **AL-063 (Ubíquo)** Toda execução deve ter prazo total (280 s por padrão, menor que o tempo limite do cliente), mesmo que ninguém cancele. *Mutação:* loop.24.
- **AL-064 (Ubíquo)** Só o app pode iniciar ou cancelar o `agent.loop`; um terminal de agente deve receber `FORBIDDEN`. *Mutação:* loop.27.
- **AL-065 (Indesejado)** `read_file` não deve ler `.git/`, `.ssh/`, `.aws/`, `.gnupg/`, `.kube/`, `.docker/`, `.pypirc`, `.htpasswd`, `.git-credentials`, `credentials(.json)`, `*.keystore|jks|kdbx|tfvars`, além de `.env`, chaves e `.npmrc`/`.netrc`. *Mutação:* loop.26.
- **AL-066 (Ubíquo)** O painel deve caber na janela, sem ser coberto por outro elemento nem estourar para o lado, de 720x480 a 1920x1080, e o botão que o abre deve estar sempre acessível. *Teste:* "resoluções".
- **AL-059 (Ubíquo)** O cliente do protocolo deve dar a `agent.loop` um tempo próprio (5 min), porque um modelo real leva mais que os 15 s das demais requisições. *Teste:* `agent-loop-daemon.test.ts`. *Mutação:* loop.19. Defeito achado ao rodar o painel com a NVIDIA real.
