# 00 — O projeto

## Em uma linha
**Calixto AI** (nome provisório): plataforma desktop para **Windows** com **canvas infinito**, **workspaces ilimitados**, **agentes de programação** em terminais, **vários provedores de IA**, execução paralela, conexões visuais e **QA automatizado**. Alternativa open source, de **código independente**, inspirada nos comportamentos *observáveis* do aplicativo **o produto de referência** (thereferência.app).

## O que NÃO é
- Não é cópia do produto de referência. **Nenhum código, asset ou segredo do produto de referência pode ser copiado.** Só comportamento observável e documentação pública.
- Não contorna licenciamento. Os arquivos de licença e o backup de trial do produto de referência **nunca** foram lidos nem alterados; não os toque.
- Não é produto pronto: hoje não roda nenhum agente de IA (ver `01-state.md`).

## Dono e preferências
- **Kauê**, fala **português (pt-BR)**. Documentos do projeto em português; comentários de código em inglês.
- Prefere que os agentes **sigam em frente sem pedir confirmação** em passos rotineiros ("pode ir", "próxima"). Só pare para ação irreversível, que sai da máquina (publicar, enviar) ou ambiguidade real.
- Exige honestidade sobre falhas: relatórios devem dizer o que foi e o que **não** foi verificado, sem simular teste.
- Máquina: Windows 11 Home (pt-BR), Git Bash + PowerShell, Node 24.14.1, pnpm 11.18.0, Python 3.12, Git 2.53, WSL disponível, **sem** Rust/Go. Existem `claude`, `codex` e o CLI do Antigravity (`agy`) instalados.

## Premissa confirmada pelo usuário (não verificada por inspeção)
As "duas IAs conectadas trabalhando em conjunto" que ele quer preservar são **Claude Code e Codex rodando dentro do produto de referência**. Não existe repositório anterior para reaproveitar. O fluxo a reproduzir: dois agentes conectados trocando `ask`/`check`/notas. Se isso estiver errado, só o FR-003 (adaptadores iniciais) muda.

## Escopo
Dentro: ver `docs/spec/functional-requirements.md` (FR-001…FR-015).
**Fora até aprovação explícita:** integração com pull requests/hosts git, acesso remoto, portais de navegador/dispositivo, assistente on-device, face de chat (existem no produto de referência, não foram pedidos).

## Onde está o quê
| Pasta | Conteúdo |
|---|---|
| `packages/core` | Domínio + persistência (SQLite): workspaces, nós, conexões, eventos, segredos, backup, quarentena, estado do app |
| `packages/protocol` | Contrato do fio (zod, NDJSON) + cliente Node. **Contrato compartilhado: mexa com cuidado** |
| `packages/agents` | Daemon (processo separado): servidor em named pipe, handlers, `PtyManager` |
| `apps/desktop` | App Electron: processo principal, preload, renderer, testes E2E |
| `docs/` | Pesquisa do produto de referência, arquitetura, especificação, ameaças, ADRs, resultados de teste, roadmap |
| `scripts/mutate.py` | Prova que os testes enxergam as defesas |
