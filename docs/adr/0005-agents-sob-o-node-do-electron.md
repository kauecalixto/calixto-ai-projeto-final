# ADR 0005 — `agents` roda sob o Node do Electron e morre com o processo principal

Data: 2026-10-21. Status: **aceito**.

## Contexto
O `agents` é um processo separado (ADR 0001). O produto não deve exigir que o usuário tenha Node instalado, e nenhum processo pode ficar órfão depois que o app fecha ou morre (T-09).

## Decisão
1. O processo principal lança o daemon com o **mesmo executável do Electron** em modo Node (`ELECTRON_RUN_AS_NODE=1`), carregando `packages/agents/src/main.ts` direto (o Node embutido, 24.21.0, remove os tipos). Verificado: o daemon sobe, serve, faz backup e passa nos testes de processo.
2. O **token de sessão** vai por stdin (nunca argv/env); o daemon imprime uma linha JSON com o nome do pipe, a quarentena e o backup sugerido.
3. **Tempo de vida:** o daemon encerra quando o stdin fecha (portável no Windows). Fechar o app, ou o processo principal morrer, fecha o stdin: o daemon termina limpo; se não terminar em 5 s, é morto à força. Resultado medido: nenhum processo sobra depois de fechar o app.
4. O processo principal **reconecta sozinho** se a conexão com o daemon cair e **encerra o app** (com aviso) se o daemon morrer sem ser pedido.

## Alternativas consideradas
- **Exigir Node no PATH:** quebra "instalar e usar".
- **Daemon como serviço do Windows independente do app:** sobreviveria à morte do app, mas exige instalação com privilégio, expõe um alvo permanente e complica atualização. Fora de escopo.
- **Daemon desanexado (`detached`) que sobrevive ao app:** deixaria PTYs/agentes rodando sem janela e sem dono visível; difícil de provar que não vaza processos.

## Consequências
- **"Os agentes sobrevivem à queda da interface" vale para o *renderer*, não para o processo principal.** Se o principal morrer, o daemon (e os PTYs futuros) morrem. Isso é deliberado nesta fase; se mais tarde a retomada de sessão após queda do app for requisito, será uma decisão nova (provavelmente via sessões persistentes do terminal, como o produto de referência faz com tmux).
- O empacotamento precisa incluir o código do `agents`, e o carregamento direto de `.ts` deverá ser trocado por um bundle (Etapa F).
- O `node-pty` já foi provado sob esse mesmo runtime (spike S-5); o gerenciador de PTY entrará dentro do `agents`.
