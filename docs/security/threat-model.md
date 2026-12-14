# Modelo de ameaças (PROPOSTA)

Escopo: app desktop local (Windows) que roda agentes de IA com acesso a terminal e arquivos. **Fato observado no produto de referência** usado como referência de risco: 20 handlers IPC no main sem validação de sender observada pelo REA (E-06, E-13); fuses `RunAsNode` e `EnableNodeCliInspectArguments` habilitados e integridade do ASAR desligada (E-05). O Calixto AI deve **não repetir** isso. (Observação estática; não é afirmação de vulnerabilidade explorável no produto de referência.)

## Ativos
Chaves de API e contas; código-fonte dos projetos do usuário; integridade dos workspaces e do histórico; o próprio sistema do usuário (execução de comandos).

## Fronteiras de confiança
1. Renderer (conteúdo não confiável: texto de agentes, Markdown, HTML de portais) ↔ main.
2. UI ↔ `agents` (named pipe local).
3. `agents` ↔ processos de agentes e APIs de modelos (saída do modelo é **não confiável**).
4. Arquivos importados (workspace, backup) ↔ app.

## Ameaças e mitigações
| ID | Ameaça | Mitigação | Teste (AC) |
|---|---|---|---|
| T-01 | Prompt injection faz agente executar comando destrutivo | Política por agente; comandos destrutivos e fora do diretório exigem aprovação humana; lista de bloqueio não é a defesa principal — **negar por padrão**; renderer só pode pedir shells controlados (`cmd`/`powershell`) e não comandos arbitrários no spawn do terminal | AC-004.6, AC-006.6, AC-004.4 |
| T-02 | Agente acessa arquivos fora do diretório autorizado (`..`, symlink, UNC, nomes 8.3) | Resolver caminho real (`realpath`) e comparar prefixo; recusar links que saem; `cwd` fixo por agente | AC-004.6 |
| T-03 | Outro processo local fala com o `agents` | **Token de sessão** (32 bytes aleatórios, comparação em tempo constante) como única autenticação; nome do pipe aleatório; nada é enviado antes do `hello` válido; `hello` em ≤3 s ou o peer é derrubado; mensagem ≤1 MiB; máx. 16 conexões simultâneas; token entregue por **stdin**, nunca por argv/env. **A ACL do pipe NÃO restringe ao usuário** (ver nota abaixo). | `agents/test/server.test.ts`, `process.test.ts` |
| T-04 | IPC do renderer abusado (XSS no renderer → main) | **Implementado e testado em Electron real:** `contextIsolation`, `sandbox`, sem `nodeIntegration`, `webSecurity`, sem `webview`; API exposta = exatamente 3 funções (`invoke`, `onEvent`, `startupInfo`) com isolamento estrito de callbacks (sem vazar `sender` ou `ports`); o main valida **remetente** (só o frame principal servido por `opencanvas://app`), **método** (só os do contrato; `hello` fora) e **parâmetros** (zod, antes de chegar ao daemon); erros viram código + mensagem segura, sem stack; mensagens grandes são recusadas no cliente; reconexão automática | `apps/desktop/test/security.test.ts` |
| T-05 | Markdown/HTML de agente injeta script; página tenta sair ou usar a rede | **Implementado e testado:** CSP restritiva em todo arquivo servido (sem `unsafe-inline`/`unsafe-eval`, `connect-src 'none'`); renderer escreve só com `textContent`/CSSOM (inclusive terminal via `<pre>`); **toda rede da sessão é cancelada** (camada independente da CSP); navegação, `window.open` e permissões recusados; servidor de arquivos próprio com contenção de caminho (testado em Node puro com 15 formas de traversal) | `security.test.ts`, `protocol-handler.test.ts` |
| T-06 | Vazamento de chave em logs, banco, exportação, backup | **Implementado:** DPAPI do usuário via `Encryptor` (ADR 0003); só texto cifrado no banco; tabela `secret` fora dos backups (com `VACUUM` para não deixar texto cifrado em páginas livres); eventos guardam só o nome; **chave sentinela** varrida em db/wal/shm/backups (UTF-8, UTF-16, base64) | AC-008.5 (`secrets.test.ts`, `backup.test.ts`) |
| T-07 | Importação maliciosa (zip-slip, JSON gigante, esquema forjado) | Validar esquema e limites de tamanho; extrair só para diretório controlado; recusar caminhos com `..` | AC-009.1 |
| T-08 | Loop de delegação consome orçamento/máquina | Profundidade, tentativas, tempo e orçamento por tarefa; detecção de ciclo | AC-006.2/3, AC-005.1 |
| T-09 | Processos órfãos após cancelar/crash | Árvores de processos encerradas via Job Object/kill recursivo; encerramento do daemon derruba todos os PTYs e netos; encerramento do app derruba daemon e shells | AC-004.2, AC-004.4 (`pty.test.ts`, `continuity.test.ts`) |
| T-10 | Cadeia de suprimentos (dependências, scripts de instalação) | Licenças e versões fixadas por lockfile; `pnpm audit` na CI; sem `postinstall` não revisado; módulos nativos compilados de fonte conhecida | AC-015.2 |
| T-11 | Adulteração do pacote/atualização | Instalador assinado quando houver certificado; atualização só por canal assinado; habilitar integridade do ASAR | revisão de release |
| T-12 | Banco corrompido derruba o app | **Implementado:** `quick_check` somente leitura na abertura (não apaga o WAL), quarentena byte a byte com `-wal/-shm`, backup válido mais novo **sugerido** e nunca aplicado sozinho; banco de versão mais nova não é movido | AC-008.4 (`recovery.test.ts`, `agents/test/process.test.ts`) |
| T-13 | QA declara sucesso falso | PASS exige código de saída 0 **e** execução registrada | AC-007.1/4 |

## Achados da Etapa A que mudaram este modelo
- **T-14 (novo, corrigido): renderer comprometido desliga o app do daemon.** Um payload > 1 MiB fazia o `agents` derrubar a conexão do processo principal, que nunca se reconectava. Mitigação: o cliente recusa mensagens grandes antes de enviar; o main reconecta sozinho. Testado por E2E e por mutação.
- **T-15 (novo): a própria trava de cadeia de suprimentos pode ser desligada em silêncio.** O pnpm 11 adicionou `minimumReleaseAgeExclude` sozinho ao instalar um Electron publicado horas antes. Mitigação: política de ≥ 7 dias, revisão de mudanças automáticas em configuração de segurança (ADR 0004).
- **T-09: processos órfãos fechado para PTYs.** O daemon morre quando o app fecha; matar o daemon derruba shell e netos; encerramento do app não deixa shells (medido em `continuity.test.ts` e `pty.test.ts`).
- **T-11 (aberto):** os testes rodam contra o Electron de desenvolvimento; `EnableNodeCliInspectArguments` e a integridade do ASAR seguem nos padrões até o empacotamento (Etapa F).

## Nota T-03: ACL real do pipe (MEDIDA em 2026-10-21)
Pipe criado por `net.createServer().listen('\\.\pipe\…')` no Node 24 / Windows 11, lido com um cliente .NET:
`D:(A;;FR;;;WD)(A;;FR;;;AN)(A;;FA;;;SY)(A;;FA;;;BA)(A;;FA;;;<SID do usuário>)`
Ou seja, **Todos (`WD`) e logon anônimo (`AN`) têm leitura**; SYSTEM, Administradores e o dono têm controle total. O texto anterior deste modelo afirmava "ACL só do usuário": **estava errado** e foi corrigido. O Node não expõe a DACL; restringi-la exige chamada nativa (`SetSecurityInfo`) ou outro transporte. Consequências aceitas por ora: outro usuário local pode abrir o pipe e tentar o `hello` (falha sem o token) e pode segurar conexões ociosas (limitado por `maxConnections`). **Regra para o futuro:** o servidor nunca deve enviar eventos nem dados antes da autenticação, pois a leitura é permitida a todos. Reavaliar com addon nativo ou ACL explícita na Etapa F.

## Riscos residuais aceitos (a confirmar pelo usuário)
- Qualquer usuário local pode ocupar até 16 conexões do pipe e atrasar o cliente legítimo (negação de serviço local), sem acesso a dados.
- Agente com aprovação desligada pode fazer qualquer coisa que o usuário Windows pode — é escolha explícita por agente, destacada na UI.
- Sem sandbox de SO na primeira versão; sandbox via WSL/Docker é opcional (como o produto de referência oferece) e fica no roadmap.

## Não coletado
Nenhuma credencial, licença, dado de usuário ou segredo do produto de referência foi lido na investigação.
