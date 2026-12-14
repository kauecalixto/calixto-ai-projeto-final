# Critérios de aceitação e plano de testes

> **Status de verificação (2026-10-21):** verificados por execução: AC-001.1–1.6, AC-004.1, AC-004.2, AC-004.4 (completo: renderer cai, daemon, shells ConPTY, PIDs, env vars e scrollback seguem), AC-008.1–008.5 (`docs/testing/etapa-a-resultados.md`). Não verificados (ainda não implementados): AC-002.*, AC-003.*, AC-004.3/4.5–4.6, AC-005.* a AC-007.*, AC-009.*, AC-015.* (AC-015.1 em particular nunca foi rodado com a rede desligada).

Formato: **AC-xxx.n** — critério verificável; *Teste*: tipo e como medir. Resultados reais são registrados em `docs/testing/` com data, comando e saída; **proibido** marcar como passou sem execução.

## FR-001 Workspaces
- **AC-001.1** Criar 50 workspaces; cada um lista só os seus nós/agentes. *Teste:* integração — criar 50, inserir nós distintos, consultar cada API por `workspace_id`; nenhuma linha de outro workspace.
- **AC-001.2** Excluir um workspace não altera os demais (contagem de linhas e checksum dos outros). *Teste:* integração.
- **AC-001.3** Duplicar produz cópia independente: editar a cópia não muda o original. *Teste:* integração.
- **AC-001.4** Arquivar oculta da lista padrão e preserva dados; desarquivar restaura. *Teste:* integração.
- **AC-001.5** Não existe limite de quantidade no código nem na configuração. *Teste:* revisão + criar 500 workspaces vazios sem erro.
- **AC-001.6** Reabrir o app restaura o último workspace, câmera e seleção de aba. *Teste:* E2E Playwright (fechar/abrir).

## FR-002 Canvas
- **AC-002.1** Zoom ancorado: o ponto mundo sob o cursor não se desloca >0,5 px após zoom. *Teste:* unitário da função `zoomAtPoint`.
- **AC-002.2** Zoom limitado a [0,1; 3]; níveis discretos percorridos em ordem. *Teste:* unitário.
- **AC-002.3** Seleção por marquee seleciona exatamente os nós que intersectam. *Teste:* unitário geométrico + E2E.
- **AC-002.4** Desfazer/refazer: grupo de N mudanças vira 1 entrada; undo restaura estado idêntico (snapshot igual). *Teste:* unitário.
- **AC-002.5** Com 2.000 nós e 20 terminais ativos, arrastar mantém ≥30 fps em máquina de referência; memória do renderer registrada. *Teste:* desempenho (medição real; limites a calibrar na Etapa B — **portão** de troca de engine do canvas).
- **AC-002.6** Nós fora da tela (>200 px) não renderizam conteúdo pesado. *Teste:* E2E contando nós montados.
- **AC-002.7** Câmera salva após ≤500 ms de ociosidade e ao trocar de workspace. *Teste:* integração.

## FR-003/FR-004 Agentes e execução
- **AC-003.1** Agente criado persiste todos os campos listados em FR-003 e recarrega idêntico. *Teste:* integração.
- **AC-003.2** ProviderAdapter e ProcessAdapter implementam interfaces distintas; trocar um provedor não altera o domínio. *Teste:* contrato com dublês.
- **AC-004.1** Executar 10 agentes em paralelo; saída de cada um chega só ao seu terminal. *Teste:* integração com processos reais (`node -e` e shells ConPTY em rede/pipe).
- **AC-004.2** Cancelar encerra a árvore de processos em ≤5 s; estado `cancelled`; nenhum processo órfão. *Teste:* integração (lista de PIDs antes/depois).
- **AC-004.3** Timeout configurado encerra e marca `failed(timeout)`. *Teste:* integração.
- **AC-004.4** Matar a UI **não** mata processos do `agents` ou terminais em execução; ao reabrir/recarregar, a UI reanexa e preserva PIDs, variáveis de ambiente e scrollback. *Teste:* E2E em Electron real (`forcefullyCrashRenderer`).
- **AC-004.5** Provedor indisponível (conexão recusada) gera erro tipado, evento registrado, UI responsiva. *Teste:* integração com servidor falso.
- **AC-004.6** Agente não lê/escreve fora do diretório autorizado (incluindo `..`, links simbólicos, caminhos UNC). *Teste:* segurança — matriz de caminhos hostis.

## FR-005/FR-006 Grafo e delegação
- **AC-005.1** Grafo `dep` com ciclo é recusado com a lista do ciclo. *Teste:* unitário (A→B→C→A).
- **AC-005.2** Ordem de execução respeita dependências; independentes rodam em paralelo até o limite de concorrência. *Teste:* integração com relógio simulado.
- **AC-006.1** `ask` a agente **não** conectado é recusado e registrado. *Teste:* integração.
- **AC-006.2** Cadeia de delegação acima de `depth` máximo é recusada. *Teste:* unitário.
- **AC-006.3** Delegação a ancestral da cadeia (loop) é recusada. *Teste:* unitário.
- **AC-006.4** Cada mensagem grava origem, destino, hora e tarefa no log de eventos. *Teste:* integração.
- **AC-006.5** `ask` em lote retorna só quando todos terminam; falha de um não perde os demais. *Teste:* integração.
- **AC-006.6** Aprovação humana exigida bloqueia a ação até decisão; recusa cancela. *Teste:* E2E.

## FR-007 QA
- **AC-007.1** Teste que falha de verdade (código de saída ≠ 0) → relatório `FAIL` com comando e saída; **nunca** `PASS`. *Teste:* integração com projeto de exemplo com bug real.
- **AC-007.2** Ciclo falha → correção por agente → reexecução → `PASS` com evidência anexada. *Teste:* E2E com agente de correção real ou dublê determinístico.
- **AC-007.3** Limite de tentativas encerra com `FAIL(limit)` e relatório. *Teste:* integração.
- **AC-007.4** Sem execução de teste (nada rodou) → `UNVERIFIED`, nunca `PASS`. *Teste:* unitário.

## FR-008/FR-009 Persistência, backup, exportação
- **AC-008.1** Encerrar o processo com `kill -9` durante gravações; ao reabrir, banco íntegro (`PRAGMA integrity_check = ok`) e último commit presente. *Teste:* integração com crash injetado (100 iterações).
- **AC-008.2** Migração N→N+1 preserva dados; migração com falha faz rollback. *Teste:* integração com bancos de fixture.
- **AC-008.3** Backup e restauração em instalação limpa reproduzem checksums lógicos. *Teste:* integração.
- **AC-008.4** Banco corrompido é movido para quarentena e o app abre com aviso e último backup oferecido. *Teste:* integração (bytes corrompidos).
- **AC-008.5** Nenhuma chave de API aparece em banco, log, exportação ou backup. *Teste:* segurança — semear chave sentinela e `grep` recursivo em todos os artefatos.
- **AC-009.1** Exportar → importar em outra instalação gera workspace equivalente; importar arquivo malformado/zip-slip é recusado. *Teste:* integração + segurança.

## FR-015 Independência
- **AC-015.1** Criar workspace e terminal local funciona sem rede e sem conta. *Teste:* E2E com rede desabilitada.
- **AC-015.2** `docs/security/dependencies.md` lista cada dependência direta com licença; CI falha em licença fora da lista permitida. *Teste:* script de auditoria.
