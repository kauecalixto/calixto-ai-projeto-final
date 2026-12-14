# 05 — Armadilhas que já custaram caro

Cada item é um incidente real deste projeto. Leia antes de começar; economiza horas.

## Teste verde, produção quebrada
- **Type stripping ≠ esbuild.** O daemon é carregado por `node src/main.ts` (remoção de tipos, só sintaxe apagável). O Vitest usa esbuild, que aceita mais. Um `constructor(private readonly x)` passou nos testes e **derrubaria o daemon na importação**. Sem `enum`, `namespace`, *parameter properties*. O teste `agents/test/strip-types.test.ts` carrega todo o código como o daemon faz.
- **Teste que passa pelo motivo errado.** Já aconteceu três vezes: um limite de conexões que já tinham fechado; "dados só no WAL sobrevivem" (passava com ou sem a correção); traversal via Electron (o Chromium normaliza `..` antes do handler, então o teste nunca exercitava o código). Cura: **remova a defesa e veja o teste falhar** (`scripts/mutate.py`).
- Chromium normaliza `..` e `%2e%2e/` antes do handler; `%5c` e `%2f` só chegam intactos em Node puro. Teste o handler de arquivos em Node (`protocol-handler.test.ts`), não só pelo Electron.

- **Janela de tempo fixa = teste instável sob carga.** `pnpm -r test` roda os pacotes em paralelo (shells, Electron, `SIGKILL`s ao mesmo tempo). Um teste que dorme 450 ms e espera N eventos falha quando o timer atrasa. Espere a **condição** com um prazo de segurança generoso.
- `pnpm -r test` **para no primeiro pacote que falha** e esconde o resto. Para diagnosticar use `pnpm -r --no-bail test` e leia o log.
- Uma falha que "passou de novo" **não está explicada**. Registre-a como desconhecida em vez de fingir que foi estabilidade.

## Ferramentas e shell
- **Comando com aspas/barras/heredoc aninhados**: o shell às vezes recusa o comando **inteiro** (nada roda, sem erro útil) ou transforma `\n` em quebra de linha real dentro de strings. Para arquivos com aspas e barras invertidas, use a ferramenta de **escrita/edição de arquivos**, não `python - <<EOF` com muitas aspas.
- **Comando em segundo plano "concluído" ≠ trabalho concluído.** O aviso pode ser do comando que *iniciou* o processo. Espere um marcador explícito (ex.: linha `finished` num log). Python redirecionado bufferiza a saída até o fim: log vazio não significa parado.
- `scripts/mutate.py` **reescreve fonte no lugar** por minutos. Não toque na árvore, não rode testes nem commite nesse intervalo.
- **Worktrees no Windows:** `git worktree remove --force` falha com "Directory not empty" quando há `node_modules` do pnpm; apague a pasta com `Remove-Item -Recurse -Force`, depois `git worktree prune` e `git branch -D`. Um worktree novo só contém o que já foi **commitado**.
- `git status` pode mostrar `M` por ruído de data/fim de linha; confirme com `git diff` ou comparando `git hash-object` com `git rev-parse HEAD:arquivo`.

## Windows
- Caminho de diretório terminado em `\` dentro de aspas **escapa a aspa final** na linha de comando (`"C:\x\"`): o Electron não achou o app. Use `path.resolve` (tira a barra final).
- Apagar pasta temporária logo depois de matar um processo dá `EPERM`: espere o `exit` e use `rmSync` com `maxRetries`.
- Processo morto por sinal tem `exitCode === null` e `signalCode` preenchido; checar só `exitCode` faz esperar um `exit` que já passou.
- A máquina é **pt-BR**: a saída do shell vem localizada ("Colunas", "versão"). Nunca case texto localizado; use marcadores próprios.
- `tasklist` serve para provar órfãos: compare PIDs de `PING.EXE` antes/depois.
- O ConPTY emite **sequências de escape** (`ESC[?25l`, `ESC[7;1H`…) e **nem sempre quebra a linha** depois do resultado. Não ancore regex em `^…$`; conte ocorrências (comando digitado + resultado = 2).
- `Error: AttachConsole failed` no stderr ao matar um PTY é ruído do helper do `node-pty`; sem efeito nos testes e sem órfãos.
- PowerShell frio leva segundos para subir: use timeouts generosos em testes que o abrem (e em `DpapiEncryptor`).

## SQLite (`node:sqlite`)
- API **experimental** (emite `ExperimentalWarning`; use `--disable-warning=ExperimentalWarning`). Mantida atrás de `packages/core`.
- **Abrir e fechar um banco em leitura-e-escrita apaga `-wal`/`-shm`.** Para checar um arquivo suspeito use `{ readOnly: true }`, senão você destrói o WAL (que pode ter transações confirmadas) antes da quarentena.
- **Corrupção de páginas internas não faz `SELECT` falhar.** Só `PRAGMA quick_check` revela (devolve linhas ≠ `ok`, não lança).
- Backup online: `VACUUM INTO`; depois remova segredos **e** `VACUUM` de novo, senão o texto cifrado fica em páginas livres.
- `synchronous=NORMAL` em WAL: `SIGKILL` não perde commit; queda de energia pode.

## Electron / Playwright
- O **pnpm 11 não baixa o binário do Electron**: `node apps/desktop/node_modules/electron/install.js`.
- O handle `Page` do Playwright fica preso em `Target crashed` depois de um crash do renderer **mesmo com o Electron já recarregado**. Pós-crash, fale com o renderer por `webContents.executeJavaScript` (helper `evalInRenderer`).
- Um `<ul>` vazio é "oculto" para o Playwright (altura zero). "Boot terminou" = marcador explícito `body[data-ready=true]`, **não** lista vazia.
- `getLastWebPreferences` existe em runtime mas falta nos tipos do Electron 44: faça *cast*.
- `forcefullyCrashRenderer()` simula crash; o main recarrega em ~1 s.
- **CSP vs xterm.js:** o `xterm.js` injeta elementos `<style>`; com `style-src 'self'` serão bloqueados. Decisão pendente (ver `06-next.md`). Não relaxe `script-src`.
- `process.execPath` no main do Electron é o próprio `electron.exe`; o daemon roda com ele em `ELECTRON_RUN_AS_NODE=1`. **Essa variável vaza para filhos** (já tratado em `cleanEnv`).
- Playwright liga `--inspect` no Electron de **desenvolvimento**; os fuses de produção ainda não foram endurecidos (T-11).

## pnpm 11 e cadeia de suprimentos
- Ao instalar um pacote muito novo o pnpm **editou sozinho** `pnpm-workspace.yaml` com `minimumReleaseAgeExclude`. Reverta. Política: versões com ≥ 7 dias (ADR 0004).
- Scripts de instalação de dependências são bloqueados; o pnpm escreve `allowBuilds: <pkg>: set this to true or false`. Decida com motivo (hoje `node-pty: false`).

## Segurança
- O pipe nomeado do Node tem ACL **legível por Todos e anônimo** (medido). Não envie dados antes da autenticação. Token por **stdin**, nunca argv/env.
- **Respostas também têm teto:** o cliente destrói o socket ao receber uma linha > 1 MiB (verificado: resposta de 1,26 MB → `CONNECTION_CLOSED`). Texto cheio de ESC escapa para 6 bytes por caractere no JSON; qualquer resposta que carregue saída de terminal precisa ser truncada para caber (ver tarefa 1d do recado de entrega).
- Um peer pode derrubar a conexão ao mandar >1 MiB; o **cliente** deve recusar antes de enviar (já faz). Quem repassa dados não confiáveis nunca deve poder desconectar o app do daemon.
- O renderer é **não confiável**: valide remetente, método e parâmetros no main; erros só com código + mensagem segura.
- Nunca escreva com `innerHTML` no renderer; use `textContent`/CSSOM.
