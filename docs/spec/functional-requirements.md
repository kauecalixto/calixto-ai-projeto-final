# Requisitos funcionais — Calixto AI

Origem: **[M]** = comportamento com evidência no produto de referência (ver `feature-matrix.md`); **[N]** = requisito novo/decisão de projeto, sem equivalente observado; **[U]** = pedido do usuário. Prioridade P0/P1/P2. Critérios de aceitação: `acceptance-criteria.md` (mesmo ID).

| ID | Requisito | Origem | Prio |
|---|---|---|---|
| FR-001 | **Workspaces ilimitados.** Criar, renomear, duplicar, arquivar, excluir, buscar e reordenar. Sem limite por licença; só recursos da máquina. Cada workspace persiste de forma independente (canvas, conexões, notas, configuração, referências a sessões, câmera). Exibir armazenamento usado. | [U] [M: F-04, F-23] | P0 |
| FR-002 | **Canvas infinito.** Pan e zoom (níveis discretos e passo configurável), zoom ancorado no cursor, cartões móveis/redimensionáveis, seleção múltipla (marquee), snap/alinhamento, grupos, notas e blocos de texto, virtualização por viewport, desfazer/refazer agrupável, salvamento automático com câmera por workspace. | [M: F-01, F-18, F-19] | P0 |
| FR-003 | **Agentes e provedores.** Dois tipos de adaptador: **ProcessAdapter** (CLI em PTY: Claude Code, Codex, shell, WSL) e **ProviderAdapter** (API: OpenAI, Anthropic, Gemini, Ollama, LM Studio, compatíveis). Cada agente: id, nome, papel, adaptador/provedor/modelo, instruções, diretório autorizado, estado, política de permissões, histórico, métricas quando houver. | [U] [M: F-02, F-07, F-09, F-21] (ProviderAdapter é [N]) | P0 |
| FR-004 | **Terminais e execução.** Sessões controladas, saída em tempo real, cancelar, timeout, falha de processo tratada, eventos registrados, UI nunca bloqueada, restrição de sistema de arquivos, aprovação antes de operação destrutiva. Processos vivem no `agents` e sobrevivem à queda da UI; retomada de sessão quando o adaptador suportar. | [M: F-02, F-03, F-24] (política de aprovação [N]) | P0 |
| FR-005 | **Grafo de tarefas.** Tipos de nó: agente, tarefa, arquivo, nota, terminal, resultado de QA, marco. Conexões com semântica: `comm`, `dep`, `ref`. O grafo `dep` é validado (ordem topológica, ciclos recusados) e dirige o agendamento; `comm` só define quem enxerga/aciona quem. | [M: F-11 parcial] (`dep` e validação são [N]) | P0 |
| FR-006 | **Comunicação multiagente.** Primitivos: `ask` (síncrono), `ask` em lote paralelo, `check` (ler saída sem enviar), ler/escrever/editar nota conectada, `recruit` (criar agente conectado), `replace`. Contexto compartilhado só entre conectados. Toda mensagem registra origem e destino. Limites de profundidade, tentativas, tempo e orçamento; recusa de ciclo de delegação; revisão humana opcional. | [M: F-11, F-17] (limites e rastreabilidade [N]) | P0 |
| FR-007 | **QA automatizado.** Agente de QA recebe critérios, inspeciona alterações, executa testes autorizados, produz relatório com evidências (comando, saída, código de saída), devolve correções aos responsáveis, reexecuta e encerra por critérios atendidos ou limite. **Nunca declara sucesso sem evidência verificável** (código de saída ≠ 0 ou ausência de execução = falha). | [U] [N] | P0 |
| FR-008 | **Persistência e recuperação.** Armazenamento transacional de workspaces, nós, conexões, configurações, tarefas, eventos, referências a sessões e artefatos; migrações de esquema versionadas; backup periódico e sob demanda com restauração testada; recuperação após encerramento inesperado; detecção de corrupção com quarentena. Chaves de API só no cofre do SO. | [U] [M: F-04, F-23] (corrupção/quarentena [N]) | P0 |
| FR-009 | **Exportação e portabilidade.** Exportar/importar workspace em formato aberto documentado (JSON + anexos em zip), sem segredos; validar esquema na importação; backups locais. | [M: F-06] | P1 |
| FR-010 | **Andares (workspace isolado por git).** Copiar workspace para branch/clone isolado; "landing" com pré-checagem, pré-visualização, diff e teste antes do merge. | [M: F-05, F-20] | P1 |
| FR-011 | **Papéis reutilizáveis** de agente e **partituras** (snapshot reutilizável de trecho do canvas). | [M: F-07] | P1 |
| FR-012 | **Atalhos configuráveis** (workspaces, terminais, conectados, atenção, salto 1–9). | [M: F-25] | P1 |
| FR-013 | **Rotinas agendadas** com histórico. | [M: F-08] | P2 |
| FR-014 | **Observabilidade.** Log de eventos por tarefa consultável na UI; métricas de uso; exportar diagnóstico sem segredos. | [N] | P1 |
| FR-015 | **Independência.** Dependências open source com licença documentada; criar workspaces locais não exige conta, assinatura nem rede. | [U] | P0 |

## Não-objetivos (sem aprovação explícita)
Integração com PRs/hosts git, acesso remoto, portais de dispositivo/navegador embutido, assistente on-device, face de chat. Existem no produto de referência (`ipc-surface.md`), mas **não** foram pedidos.

## Premissas e itens abertos
- **A1.** A "integração preservada das duas IAs" não foi localizada (`current-state.md`). Até a Fase 4, FR-003/FR-006 cobrem o fluxo "dois agentes conectados cooperando" por paridade.
- **A2.** Semântica de direção de conexão e canal CLI↔app do produto de referência não verificadas; o Calixto AI define a sua (conexão `comm` **bidirecional** por padrão, configurável).
- **A3.** Valores de limites de delegação (profundidade 3, tentativas 3) são **padrões propostos**, configuráveis.
