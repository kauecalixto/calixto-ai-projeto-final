# Etapa A — resultados de teste (execuções reais)

Data: 2026-10-21. Máquina: Windows 11 Home 10.0.26300, Node 24.14.1, pnpm 11.18.0, Vitest 5.0.5. Código: `packages/core`.

## Comandos
```
pnpm -r typecheck
pnpm -r test                                   # 17 testes
CRASH_ITERATIONS=100 npx vitest run test/crash.test.ts   # AC-008.1 completo
```

## Resultados
| Critério | Teste | Resultado |
|---|---|---|
| AC-001.1 (50 workspaces independentes; id de outro workspace recusado; FK composta recusa conexão cruzada) | `workspaces.test.ts` (3 testes) | passou |
| AC-001.2 (excluir um não altera os demais) | `workspaces.test.ts` | passou |
| AC-001.3 (duplicata independente; grupos e conexões remapeados) | `workspaces.test.ts` | passou |
| AC-001.4 (arquivar/desarquivar) | `workspaces.test.ts` | passou |
| AC-001.5 (sem limite: 500 workspaces) | `workspaces.test.ts` | passou |
| AC-001.6 (reabrir app restaura câmera/último workspace) | — | **não coberto**: depende da UI (Etapa B). Câmera por workspace testada no banco. |
| AC-008.1 (crash safety) | `crash.test.ts`, **100 iterações** de `SIGKILL` real | passou: `integrity_check = ok`, `foreign_key_check` vazio, nós = 10 × lotes, nada confirmado se perdeu (13,8 s) |
| AC-008.2 (migrações: preserva dados; falha faz rollback; schema mais novo recusado) | `migrations.test.ts` (4 testes) | passou |
| AC-008.3 (backup/restauração) | — | **não implementado** |
| AC-008.4 (quarentena de banco corrompido) | — | **não implementado** |

## Verificação de que o teste de crash detecta falhas
Mutação temporária: o escritor passou a gravar **sem transação**. Resultado: o teste **falhou** (`expected 211 to be 210`), isto é, detectou lote rasgado. Fixture restaurada e teste voltou a passar. Sem essa mutação o 100/100 não provaria nada.

## Um bug encontrado e corrigido pelos testes
Na primeira execução, 9 de 17 falharam: `assertFiniteBox` validava **todas** as chaves do input (inclusive `kind` e `payload`) como números. Corrigido para validar só `x/y/w/h`. Segunda execução: 17/17.

## Limites do que foi provado
- `SIGKILL` do processo, não queda de energia: `synchronous=NORMAL` em WAL pode perder as últimas transações num corte de energia (sem corromper). Documentado em `db.ts`.
- O teste roda em tmp local, sem antivírus corporativo nem disco lento.
- `node:sqlite` emite `ExperimentalWarning`; API pode mudar (mitigação no ADR 0002).


---

# Parte 2 — contrato IPC e `agents`

Pacotes: `packages/protocol` (zod, NDJSON, cliente Node) e `packages/agents` (servidor em named pipe, handlers finos sobre o `core`, `main.ts` como processo separado).

## Comando
```
pnpm -r typecheck
pnpm -r test          # core 17 + agents 19 = 36 testes
```

## Resultados (execução real)
| Critério | Teste | Resultado |
|---|---|---|
| T-03 token certo aceito; token errado recusado e conexão encerrada; servidor continua atendendo | `server.test.ts` | passou |
| T-03 qualquer método antes do `hello` recusado, **sem vazar dados** (verificado com um workspace "secret project" existente) | `server.test.ts` | passou |
| T-03 lixo antes da autenticação; peer mudo derrubado por timeout; limite de 3 conexões inativas (4ª recusada, as 3 intactas) | `server.test.ts` | passou |
| Mensagem acima do limite fecha só aquela conexão; JSON malformado após auth não derruba a conexão | `server.test.ts` | passou |
| `__proto__`, `constructor`, `toString`, `hello` → `METHOD_NOT_FOUND`; parâmetros inválidos/extras → `INVALID_PARAMS` sem stack nem caminho; falha interna → `INTERNAL` genérico | `server.test.ts` | passou |
| Ida e volta completa (criar, nós, conexões, câmera, duplicar, arquivar, excluir) e isolamento entre workspaces pela rede; mapeamento `NOT_FOUND`/`VALIDATION` | `server.test.ts` | passou |
| Constantes de nó/conexão idênticas em `protocol` e `core` | `server.test.ts` | passou |
| Cliente some abruptamente: daemon e dados intactos | `server.test.ts` | passou |
| Token **não** aparece na linha de comando do processo (lido via `Win32_Process.CommandLine`); dados sobrevivem a reinício; fechar stdin encerra com código 0 | `process.test.ts` | passou |
| Daemon morto com `SIGKILL` depois de 25 gravações: nada se perde ao reiniciar | `process.test.ts` | passou |
| AC-004.4 (UI morre, agentes seguem) | — | **parcial:** provado que o *daemon* sobrevive à morte do cliente; agentes/PTYs ainda não existem |

## Mutações (o teste precisa falhar quando a defesa some)
| Defesa removida | Teste que falhou |
|---|---|
| comparação de token vira "sempre verdadeiro" | `rejects a wrong token…`, `a hello with the wrong token is rejected…` |
| checagem `Object.hasOwn` de métodos | `unknown methods, including prototype names…` |
| `maxConnections` | `caps simultaneous connections…` |
Todas restauradas e a suíte voltou a 19/19. Na primeira versão, o teste do limite de conexões **passava pelo motivo errado** (os sockets já tinham fechado); foi reescrito e só então a mutação o derrubou.

## Bugs meus achados pelos testes
1. Hook `afterEach` esperava o evento `exit` de um processo já morto por sinal (`exitCode` é `null` quando há `signalCode`). Corrigido com `isRunning`.
2. `rmSync` da pasta temporária corria contra o Windows liberando o arquivo do banco. Corrigido com espera de saída e retentativas.

## Descoberta: a ACL do pipe não é restrita ao usuário
Medida com cliente .NET: `D:(A;;FR;;;WD)(A;;FR;;;AN)(A;;FA;;;SY)(A;;FA;;;BA)(A;;FA;;;<usuário>)`. Todos e anônimo têm leitura. O modelo de ameaças dizia o contrário e foi corrigido (`docs/security/threat-model.md`, nota T-03). Mitigações: token, nada enviado pré-autenticação, limite de conexões.

## Não coberto
Teste de carga/concorrência; endurecimento da ACL; eventos push (não existem).

---

# Parte 3 — cofre de segredos, backup, restauração e quarentena

Código: `packages/core/src/{secrets,dpapi,backup,integrity,recovery}.ts`, migração 2 (tabela `secret`), integração em `packages/agents/src/main.ts`.

## Comandos
```
pnpm -r typecheck
pnpm -r test                                                   # core 42 + agents 21 = 63 testes
CRASH_ITERATIONS=100 pnpm --filter @calixto/core exec vitest run test/crash.test.ts
python -I scripts/mutate.py                                    # remove uma defesa por vez; todo teste relevante deve falhar
```

## O que foi descoberto antes de escrever o código (sonda real, `node:sqlite` no Node 24)
| Situação | O que o SQLite faz | Consequência |
|---|---|---|
| Arquivo que não é banco | lança `errcode 26` | detectável pelo erro |
| Arquivo truncado | lança `errcode 11` | detectável pelo erro |
| **Páginas internas danificadas, cabeçalho intacto** | **`SELECT count(*)` funciona normalmente**; `quick_check` devolve linhas diferentes de `ok` e **não lança** | só `quick_check` detecta; olhar apenas erros de abertura **não basta** |
| Abrir e fechar (leitura e escrita) um arquivo com `-wal`/`-shm` ao lado | **apaga** `-wal` e `-shm` | checar um banco corrompido destruiria o WAL antes da quarentena |
| Abrir **somente leitura** | preserva os sidecars e **lê** dados que estão só no WAL (arquivo principal 4 KB, WAL 832 KB, 200 linhas só no WAL) | a checagem de abertura é somente leitura |

## Resultados
| Critério | Teste | Resultado |
|---|---|---|
| AC-008.3 backup e restauração em caminho limpo reproduzem o estado lógico | `backup.test.ts` (7 workspaces, 14+ nós, conexões, câmera, eventos) | passou |
| AC-008.3 snapshot consistente **com outro processo gravando** (12 backups, cada um com nós = 10 × lotes e `integrity_check ok`; o escritor avançou entre eles) | `backup.test.ts` | passou |
| Backup adulterado é detectado (checksum) e recusado; o destino **não** é tocado; manifesto ausente/inválido/de versão mais nova é recusado | `backup.test.ts` | passou |
| Restaurar sobre um banco existente move o antigo para quarentena (conteúdo conferido), não apaga | `backup.test.ts` | passou |
| Retenção mantém os N mais novos e **sempre ao menos 1**; manifestos saem junto | `backup.test.ts` | passou |
| Agendador gera backups repetidos e para quando mandado | `backup.test.ts` | passou |
| AC-008.4 arquivo que não é banco → quarentena **byte a byte idêntica** (sha256), banco novo utilizável | `recovery.test.ts` | passou |
| AC-008.4 dano de páginas que consultas comuns **não percebem** → quarentena | `recovery.test.ts` | passou |
| AC-008.4 arquivo truncado → quarentena | `recovery.test.ts` | passou |
| AC-008.4 `-wal`/`-shm` velhos vão **junto** para a quarentena (senão poderiam ser reaplicados ao banco novo) | `recovery.test.ts` | passou |
| Banco saudável: intocado, sem criar pasta de quarentena | `recovery.test.ts` | passou |
| Banco de versão **mais nova**: recusado com `SchemaTooNewError` e **não** movido (sha256 igual) | `recovery.test.ts` | passou |
| Oferece o backup **válido** mais novo (pula um adulterado), **nunca restaura sozinho**; sem backup válido diz `null` | `recovery.test.ts` | passou |
| Depois de `SIGKILL`, todo lote confirmado continua lá, parte só no WAL, nada em quarentena | `recovery.test.ts` | passou (ver ressalva abaixo) |
| AC-008.5 chave sentinela **ausente** em db, wal, shm e backups (varredura em UTF-8, UTF-16 e base64); a varredura **acha** a sentinela quando ela é gravada em claro | `secrets.test.ts` | passou |
| Log de eventos registra o nome do segredo, nunca o valor; blob adulterado é recusado, não decifrado em lixo; nomes e valores inválidos recusados | `secrets.test.ts` | passou |
| DPAPI real do Windows: ida e volta, texto cifrado não contém o texto claro, adulteração recusada, integração com o cofre | `secrets.test.ts` | passou (~segundos por operação) |
| Daemon como processo: backups periódicos automáticos, todos verificáveis | `agents/test/process.test.ts` | passou |
| Daemon com banco destruído: sobe, põe em quarentena, atende com banco novo, **sugere** o backup mas não aplica | `agents/test/process.test.ts` | passou |
| AC-008.1 repetido depois das mudanças: 100 `SIGKILL`s | `crash.test.ts` | passou (17,9 s) |

## Mutações (`scripts/mutate.py`): 7 de 7 detectadas
| Defesa removida | Teste que falhou |
|---|---|
| M1 checagem abre em leitura e escrita (apaga o WAL) | `stale -wal/-shm files move with the corrupt database…` |
| M2 backup sem `VACUUM` depois de retirar os segredos | `secrets are never in a backup…` (texto cifrado ficava em página livre) |
| M3 backup mantém a tabela de segredos | `secrets are never in a backup…` |
| M4 checagem ignora o resultado do `quick_check` | `page-level damage that ordinary queries do NOT notice…` |
| M5 `verifyBackup` pula o checksum | `a damaged backup is detected and refused…` |
| M6 segredos gravados em claro | varredura da sentinela, DPAPI e ida e volta |
| M7 restauração apaga o banco existente | `restoring over an existing database moves it to quarantine…` |

## Erros meus que os testes e as mutações expuseram
1. **Bug real:** a primeira versão da checagem abria o arquivo em leitura e escrita e **apagava o WAL** antes da quarentena (confirmado por sonda). Corrigido com abertura somente leitura.
2. O teste "chave não aparece no backup" procurava a palavra `anthropic`, mas o **nome** do segredo está no log de eventos por projeto. Reformulado: o que não pode aparecer é o valor e o texto cifrado (usa um cifrador com marcador reconhecível).
3. **Teste que prometia mais do que provava:** "dados só no WAL sobrevivem à checagem" passava mesmo com a checagem em leitura e escrita (M1 não o derrubou), porque num banco saudável o WAL é reaplicado de qualquer forma. Renomeado e comentado como guarda de regressão do caso saudável; quem guarda a correção é o teste dos sidecars.
4. Um teste abria bancos sem fechar (Windows não apaga a pasta); remoção do trecho inútil.
5. Escrita de arquivo por script Python transformou `\n` em quebra de linha real num teste; corrigido e conferido por typecheck.

## Limites do que foi provado
- `SIGKILL`, não queda de energia. Com `synchronous=NORMAL` as últimas transações podem se perder num corte de energia.
- **Restauração é offline**: exige o banco fechado e não há comando na interface nem RPC; `restoreBackup` é função de biblioteca.
- **Segredos não vão para backup nem exportação.** Depois de restaurar, o usuário precisa redigitar as chaves de API. Isso é decisão de projeto (o texto cifrado é amarrado ao usuário do Windows).
- DPAPI protege contra outros usuários e contra leitura do disco; **não** contra código rodando como o mesmo usuário (a "entropia" só amarra o blob ao aplicativo).
- DPAPI via PowerShell custa uma subida do PowerShell por operação; o chamador deve guardar o valor decifrado em memória.
- Não testado: banco **bloqueado por outro processo** (a checagem relança o erro em vez de mover o arquivo, por projeto, mas não há teste); disco cheio; antivírus; bancos de vários GB (a checagem `quick_check` lê o arquivo inteiro a cada abertura).
- Nomes dos segredos aparecem no log de eventos e nos backups.

## Estado da Etapa A contra o portão do roadmap
AC-001.1 a 1.5, AC-008.1 a 008.5, AC-008.2 e os dois spikes: **verificados por execução**. AC-001.6 (reabrir o app restaura câmera) e AC-004.4 completo (agentes sobrevivem à queda da interface) dependem da interface e de PTYs: **não verificados**. *(Atualizado pela Parte 4: o app Electron existe e AC-001.6 foi verificado.)*

---

# Parte 4 — app desktop (Electron 44.7.2)

Código: `apps/desktop` (`src/main.ts`, `daemon.ts`, `rpc.ts`, `security.ts`, `preload.cjs`, `renderer/`), `packages/core/src/appstate.ts` (migração 3), ajustes em `packages/protocol` e `packages/agents`.
Ambiente: Windows 11 Home 10.0.26300, Electron 44.7.2 (Node 24.21.0), Playwright-core dirigindo o Electron **real** (janela de verdade, daemon como processo filho).

## Comandos
```
pnpm install
node apps/desktop/node_modules/electron/install.js    # o pnpm 11 não roda o postinstall do Electron
pnpm -r typecheck
pnpm -r test                    # core 45 + agents 23 + desktop 37 = 105 testes
pnpm --filter @calixto/desktop start               # abre o app
python -I scripts/mutate.py [core|agents|desktop]     # 25 mutações (8 core, 1 agents, 16 desktop)
```

## Resultados (execução real)
| Critério | Teste | Resultado |
|---|---|---|
| **AC-001.6** reabrir restaura o último workspace ativo, a **câmera bit a bit** (não só o valor arredondado na tela), as notas, a lista; o outro workspace mantém câmera padrão e zero nós; a seleção feita também é lembrada na abertura seguinte | `continuity.test.ts` (3 aberturas do app) | passou |
| AC-004.4 (metade do daemon): renderer derrubado à força (`forcefullyCrashRenderer`) é recarregado, o **daemon mantém o mesmo pid**, os dados seguem e o app volta a funcionar | `continuity.test.ts` | passou |
| O daemon nunca sobrevive ao app: pid some em ≤15 s depois de fechar | `continuity.test.ts` | passou |
| Banco danificado na inicialização: quarentena, **banner explicativo** na tela, app utilizável | `continuity.test.ts` | passou |
| Segunda instância no mesmo diretório de dados sai com código 0 e deixa a primeira intacta (mesmo pid do daemon) | `continuity.test.ts` | passou |
| Janela: `contextIsolation`, `sandbox`, sem `nodeIntegration`, `webSecurity`, sem `webview` | `security.test.ts` | passou |
| Página sem `require/process/module/Buffer/ipcRenderer/electron`; API exposta = exatamente `invoke` e `startupInfo` | `security.test.ts` | passou |
| IPC recusa métodos fora do contrato (incluindo `hello`, `__proto__`, `constructor`, vazio, objeto com `toString` malicioso); parâmetros inválidos → `INVALID_PARAMS` sem stack nem caminho | `security.test.ts` | passou |
| **Payload de 3 MiB do renderer não derruba a conexão com o daemon** | `security.test.ts`, `agents/server.test.ts` | passou (depois da correção, ver abaixo) |
| Reconexão automática se a conexão com o daemon cair por qualquer motivo, sem pedido falho no meio | `security.test.ts` | passou |
| IPC de uma página que o app não serviu (janela `data:` com o mesmo preload) → `untrusted sender` | `security.test.ts` | passou |
| Todo arquivo servido leva a CSP completa + `nosniff`; script inline injetado é bloqueado pela CSP e **não executa**; permissões negadas | `security.test.ts`, `protocol-handler.test.ts` | passou |
| Rede: `fetch`, XHR, `<img>`, `<script src>`, WebSocket, beacon da página **não chegam a um servidor local** (contador de requisições = 0); navegação e `window.open` recusados; a camada de **sessão** bloqueia sozinha uma página sem CSP | `security.test.ts` | passou |
| Servidor de arquivos: 5 arquivos servidos corretamente; 15 formas de traversal/estranhos → 404 sem vazar o arquivo de fora | `protocol-handler.test.ts` (18 testes, Node puro) | passou |

## Mutações: 25 de 25 com o resultado esperado
Cada defesa foi removida individualmente e a suíte relevante precisou falhar (`scripts/mutate.py`). Como foi executado: a rodada completa tinha 24 mutações e apontou uma inesperada, `desktop.3` (as duas checagens de traversal removidas e nenhum teste falhou). Isso mostrou que o teste E2E não exercitava o código; criei o teste unitário em Node puro. Ao fazê-lo vi que a expectativa da `3b` também estava errada (eu a dava como "sobrevive"; ela é detectada). Acrescentei a `3c` e **reexecutei as quatro mutações de traversal** (`3`, `3a`, `3b`, `3c`): todas conforme o esperado. As outras 21 (8 do core, 1 do agents, 12 do desktop) vêm da rodada completa anterior; o código-fonte não mudou entre as duas. Resumo da parte nova:

| Defesa removida | Teste que falhou |
|---|---|
| sandbox da janela | `has the secure webPreferences` |
| validação de remetente do IPC | `ignores IPC from any page it did not serve itself` |
| CSP nos arquivos servidos | scripts inline, CSP em toda resposta, traversal |
| bloqueio de rede da sessão | `the session layer blocks network on its own…` |
| guarda de `will-navigate` | `navigation away and window.open are refused` |
| `window.open` liberado | idem |
| preload coage qualquer valor a nome de método | `refuses methods the contract does not define` |
| relay encaminha qualquer nome de método | idem |
| reconexão automática | `if the connection to the daemon drops… reconnects` |
| recarga do renderer após crash | `a crashed renderer is reloaded…` |
| memória do workspace ativo | `restores the last active workspace…` |
| salvamento da câmera | idem |
| cliente envia mensagem gigante | `the CLIENT refuses to send an oversized request` |
| **traversal: as duas checagens juntas** | `protocol-handler.test.ts` (múltiplos casos) |
| traversal: só a checagem de contenção (`startsWith`) | `..%2f…` serve o arquivo de fora → detectado |
| traversal: prefixo sem separador (`renderer-evil`) | detectado |
| traversal: só a checagem de backslash | **sobrevive, como esperado**: a contenção cobre o mesmo caso (redundância deliberada) |

## Problemas reais encontrados (e corrigidos)
1. **Renderer podia desligar o app do próprio serviço.** Um payload > 1 MiB enviado pela página fazia o `agents` derrubar a conexão do processo principal, que nunca se reconectava: todo pedido seguinte dava `CONNECTION_CLOSED`. Correção: o cliente do protocolo **recusa** mensagens grandes antes de enviar (`BAD_REQUEST`) e o processo principal **reconecta sozinho** se a conexão cair por qualquer motivo.
2. **O pnpm 11 desligou a própria trava de segurança em silêncio**: ao instalar o Electron 45.0.0 (publicado horas antes), adicionou `minimumReleaseAgeExclude` ao `pnpm-workspace.yaml`. Revertido; versão fixada em 44.7.2 (8 dias). ADR 0004.
3. **Preload usava `String(method)`**: um objeto com `toString` virava nome de método válido. Agora só `string` passa; o resto vira `null` → `METHOD_NOT_FOUND`.
4. **Meu teste de traversal não detectava a ausência das checagens** (mutação sobreviveu): o Chromium normaliza `..` e `%2e%2e/` antes do handler, então o teste via `net.fetch` nunca exercitava o código. Criei o teste unitário em Node puro, onde `%5c` e `%2f` chegam intactos. Ao fazê-lo, também **corrigi uma expectativa errada minha**: eu dizia que remover só a checagem de contenção sobreviveria; na verdade `..%2f` a contorna, e o teste a detecta.

## Erros meus nos testes (não do produto)
- `APP_DIR` terminava em `\`: no Windows `"…\dir\"` escapa a aspa final e o Electron não achava o app (5 testes falhando com "Process failed to launch").
- "Boot concluído" era inferido de lista vazia, indistinguível de "ainda não carregou"; agora há `data-ready` explícito.
- Playwright: o handle `Page` fica preso em `Target crashed` depois de um crash do renderer **mesmo com o Electron já recarregado** (confirmado pelo main: `gone:crashed` → `did-finish-load` em ~1 s). Os testes pós-crash falam com o renderer via `webContents.executeJavaScript`.
- A primeira execução em segundo plano do `mutate.py` parecia "concluída" porque o evento era do comando que a **iniciou**; a execução seguia mutando arquivos. Esperei o marcador `finished` antes de tocar na árvore. (Esse script também podia reescrever fins de linha; agora lê e grava bytes. Conferi por hash que todos os arquivos mutados voltaram idênticos ao commit.)

## Limites do que foi provado
- Renderer em JavaScript puro, sem bundler e **sem checagem de tipos** (o typecheck cobre `src/` e `test/`, não `renderer/`).
- Testes rodam contra o Electron de **desenvolvimento** (com `--inspect` que o Playwright liga). **Não há empacotamento nem instalador**; fuses do Electron (`EnableNodeCliInspectArguments`, integridade do ASAR) continuam nos padrões e precisam ser endurecidos na Etapa F (T-11).
- O app só abre em **uma janela**; sem teste de acessibilidade, alto DPI, nem de aparência.
- Se o **processo principal** do Electron morrer, o daemon morre junto (stdin fecha) — decisão deliberada contra órfãos (ADR 0005). Logo, "agentes sobrevivem à queda" vale para o **renderer**, não para o main; PTYs ainda não existem.
- Sem teste de carga, de muitos workspaces na UI, nem com Windows Defender ativo em máquina corporativa.
- `AC-015.1` (funcionar sem rede) **não foi testado explicitamente**; o renderer não usa rede, mas nunca rodei com a rede desligada.
- Dependência experimental: `node:sqlite` (ADR 0002).

## Estado da Etapa A contra o portão do roadmap
Verificados por execução: AC-001.1 a 1.6, AC-008.1 a 008.5, os spikes S-1 a S-5 (refeitos no 44.7.2 onde aplicável) e o contrato IPC/daemon/app. **AC-004.4 completo (agentes/PTYs sobrevivem à queda da interface) depende da Etapa C.** O `node-pty` já foi provado sob o runtime do Electron (S-5) e o daemon já roda sob esse runtime; o que falta é o gerenciador de PTY em si.


---

# Parte 5 — Terminais, Exposição via Protocolo, UI Desktop e Fechamento de AC-004.4

Data: 2026-10-21. Autor: Antigravity.
Pacotes: `packages/protocol`, `packages/agents`, `apps/desktop`.

## Comandos
```
pnpm -r typecheck
pnpm -r test
python -I scripts/mutate.py
```

## Resultados (execução real)
| Critério | Teste | Resultado |
|---|---|---|
| AC-004.1 (Terminais em paralelo via rede NDJSON / named pipe; saída restrita ao seu terminal) | `packages/agents/test/terminal-server.test.ts` | passou |
| AC-004.2 (Cancelar encerra a árvore ConPTY; sem processos órfãos) | `terminal-server.test.ts`, `pty.test.ts` | passou |
| AC-004.4 (E2E em Electron real: crash forçado do renderer preserva daemon, PID do shell, variáveis de ambiente e scrollback; app fechado limpa shells) | `apps/desktop/test/continuity.test.ts` | passou (4.46 s) |
| T-03 (Eventos de terminal transmitidos exclusivamente a clientes autenticados; cliente mudo/lento derrubado sem afetar daemon) | `terminal-server.test.ts` | passou |
| T-04 (Preload expõe exatamente `invoke`, `onEvent`, `startupInfo`; callback de `onEvent` não vaza `sender` nem `ports`) | `apps/desktop/test/security.test.ts` | passou |
| T-05 (Terminal renderizado com `<pre>` + `textContent` e remoção de escapes ANSI, sem violação de CSP `style-src 'self'`) | `continuity.test.ts`, `security.test.ts` | passou |
| Proteção contra estouro de linha no scrollback (truncagem de cauda < 700 KiB para garantir payload < 1 MiB) | `terminal-server.test.ts` | passou |

## Mutações: 31 de 31 com o resultado esperado
Foram adicionadas as mutações `agents.3` a `agents.6` e `desktop.14` ao `scripts/mutate.py`, todas detectadas e mortas por testes reais.

## Estado do AC-004.4
**AC-004.4 100% verificado por execução real em Electron.**
