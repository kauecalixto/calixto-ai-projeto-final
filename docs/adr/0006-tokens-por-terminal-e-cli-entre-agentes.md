# ADR 0006 — Tokens por terminal e CLI de comunicação entre agentes

Data: 2026-10-21. Status: **aceito**.

## Contexto
Na arquitetura do produto de referência, agentes de IA executam em terminais reais e colaboram através de um CLI embutido (`ask`, `check`, `notes`).
No Calixto AI:
1. `PtyManager.cleanEnv` saneia o ambiente do shell removendo `ELECTRON_*`, `CALIXTO_*` e `NODE_OPTIONS` para evitar que `ELECTRON_RUN_AS_NODE=1` vaze para os processos filhos.
2. A ACL do Named Pipe no Windows 11 permite leitura por qualquer processo local (conforme medição registrada em T-03).
3. Entregar o token mestre de sessão do aplicativo aos shells dos terminais permitiria que qualquer script ou comando executado pelo modelo tivesse acesso irrestrito a todos os métodos do daemon (inclusive apagar workspaces e banco de dados).

## Decisão
1. **Token Efêmero por Terminal:** Ao criar um terminal (`PtyManager.create`), o servidor gera um token criptograficamente seguro (32 bytes hex) associado exclusivamente ao `terminalId` e `workspaceId` criados.
2. **Injeção Deliberada Pós-Saneamento:** A limpeza do ambiente (`cleanEnv`) continua ativa contra herança acidental, mas o `PtyManager` injeta explicitamente apenas três variáveis no processo filho:
   - `CALIXTO_PIPE`: caminho do named pipe do daemon.
   - `CALIXTO_TERMINAL_ID`: identificador único do terminal.
   - `CALIXTO_TOKEN`: token restrito e efêmero do terminal.
3. **Fronteira de Confiança (Conexão Visual = Permissão):**
   - O token de terminal só autoriza chamadas da API de colaboração (`agent.ask`, `agent.check`, `agent.listConnected`, `note.read`, `note.write`).
   - O daemon valida que o nó associado ao terminal possui uma conexão visual direcionada do tipo `comm` para o nó de destino no mesmo workspace (`AC-006.1`). Sem conexão `comm`, o pedido é negado imediatamente com código `FORBIDDEN`.
4. **Ciclo de Vida do Token:** O token é invalidado e expulso da memória no momento exato em que o terminal correspondente encerra (`terminal.kill` ou saída do processo filho).
5. **Ferramenta de Linha de Comando (`calixto`):** Fornecer um utilitário CLI invocável nos terminais (`calixto ask <alvo> "<prompt>"`, `calixto check <alvo>`, `calixto notes list/read/write`) que lê as variáveis de ambiente injetadas e realiza a chamada IPC padronizada com o daemon.

## Alternativas consideradas
- **Compartilhar o token de sessão do aplicativo:** Rejeitado. Violaría o princípio do menor privilégio; um prompt injection em um agente permitiria controle administrativo total do daemon.
- **Comunicação exclusiva por sockets TCP de loopback:** Rejeitado. Named pipes no Windows oferecem melhor isolamento e não competem por portas efêmeras de rede.
- **Sem tokens locais (confiar no PID):** Rejeitado. PIDs podem ser reciclados pelo Windows, criando risco de confusão de identidade entre processos finalizados e novos.

## Consequências
- A segurança entre agentes é formalmente garantida pelo grafo de conexões visuais desenhado pelo usuário no canvas.
- O CLI de terminais funciona de forma transparente em qualquer shell (`cmd`, `powershell`) sem requerer configuração manual de portas ou credenciais pelo usuário.
