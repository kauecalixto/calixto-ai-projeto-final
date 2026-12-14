# memory/probes — experimentos que sustentam afirmações da documentação

Scripts **descartáveis e reproduzíveis**: cada um responde a UMA pergunta sobre o comportamento real do Windows/Node/Electron e imprime o resultado. Não fazem parte da suíte de testes e não dependem dela. Rode do **checkout/worktree** (caminhos relativos). Se o resultado de algum mudar, **a documentação que o cita está desatualizada**: corrija-a.

| Sonda | Pergunta | Como rodar | Resultado observado em 2026-10-21 | Onde importa |
|---|---|---|---|---|
| `big-reply.mjs` | O que o cliente do protocolo faz com uma resposta > 1 MiB? | `node --disable-warning=ExperimentalWarning memory/probes/big-reply.mjs` | Linha de 1.258.346 bytes → `CONNECTION_CLOSED` e o cliente fica fechado | `terminal.scrollback` **precisa truncar** (tarefa 1d do recado de entrega) |
| `orphan-after-daemon-kill.cjs` | Se o dono de um ConPTY morre à força, os filhos sobrevivem? | `node memory/probes/orphan-after-daemon-kill.cjs` | Shell **e** neto (`start /b ping`) somem em < 500 ms; sem órfãos | ADR 0005, T-09. **Não cobre** neto que se desanexa do console |
| `pty-raw-output.mjs` | Que bytes um shell real emite para um `echo`? | `node --disable-warning=ExperimentalWarning memory/probes/pty-raw-output.mjs` | Resultado vem entre sequências de escape e **sem quebra de linha depois**; banner em pt-BR; `hello-pty-ok` aparece 2× (digitado + resultado) | Testes de terminal: **conte ocorrências**, não ancore `^…$`, não case texto localizado |
| `pipe-acl.ps1` | Quem pode abrir o named pipe que o Node cria? | `.\memory\probes\pipe-acl.ps1` (PowerShell) | `D:(A;;FR;;;WD)(A;;FR;;;AN)(A;;FA;;;SY)(A;;FA;;;BA)(A;;FA;;;<usuário>)`: **Todos e anônimo têm leitura** | T-03: a única autenticação real é o token; nunca enviar antes do `hello`; endurecer na Etapa F |

Convenção: ao descobrir algo novo e não óbvio sobre o ambiente, escreva uma sonda aqui (uma pergunta, um comando, o resultado com data) em vez de só afirmar na documentação.
