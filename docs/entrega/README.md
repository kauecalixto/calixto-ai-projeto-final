# Entrega do projeto final (PdA)

Datas (conforme o formulário de entrega): entrega até **segunda-feira, 14/12/2026**; cada squad apresenta em **7 minutos** no dia 14/12. Vídeo de pitch de 2 a 3 minutos (YouTube, pode ser não listado).

## Para quem é
Pessoas que trabalham com vários agentes de IA ao mesmo tempo e perdem o controle: qual agente está fazendo o quê, quem pode falar com quem, o que ele pode ler. O Calixto AI põe cada agente num terminal real em um canvas e usa os fios entre eles como permissões.

## Onde cada requisito da rubrica está

| Requisito | Onde |
|---|---|
| Produto de ponta a ponta | App desktop: `apps/desktop` (interface), `packages/agents` (daemon), `packages/core` (dados) |
| Front e back | Renderer Electron + daemon por named pipe com token |
| Dados persistidos | SQLite com migrações, backup e recuperação (`packages/core`, ADR 0002) |
| Tratamento de erros | `ValidationError`/`ForbiddenError`, quarentena de banco corrompido, retry com backoff |
| IA integrada, visível | Agentes em terminais (Claude Code, Codex etc.) e chat com tradução |
| IA integrada, por trás dos panos | `agent.loop`: assistente do workspace com ferramentas |
| Loop explícito, tools, limite | `packages/agents/src/loop/agent-loop.ts` (`for` com `maxTurns`, teto 20) |
| Rodízio de modelos gratuitos | `packages/agents/src/loop/router.ts` e `rotation.ts` (Gemini, depois Groq) |
| Evals | `packages/agents/evals/` e `pnpm --filter @calixto/agents eval:real` |
| Prompt injection | `loop/untrusted.ts`, ferramentas somente leitura, `test/agent-loop-injection.test.ts` |
| Logs de cada tool call | `toolLog` do resultado e evento `agent.loop` no log do workspace |
| Estrutura de harness no repositório | `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.claude/skills/`, `memory/` |
| Linter e CI | Biome (`pnpm lint`) e `.github/workflows/ci.yml` |
| Agente de revisão | Job `revisao-ia` do CI (`scripts/review-agent.mjs`) |
| Testes e2e | `apps/desktop/test` (Electron real) |
| Specs EARS | `docs/spec/agent-loop-ears.md` |
| `.env` fora do Git | `.gitignore`; as chaves ficam no cofre (`packages/core/src/secrets.ts`) |
| Histórico do Git como relatório | Conventional Commits |
| 2 PRs por pessoa | Ver "PRs" abaixo |

## PRs
Três PRs empilhados no repositório `kauecalixto/calixto-ai-projeto-final` (cada base é a branch do anterior, então o diff de cada um mostra só a sua parte):
1. #1 `feat/agent-loop` (base `main`): loop de agente, rodízio, prompt injection, evals.
2. #2 `chore/qualidade-ci` (base `feat/agent-loop`): Biome, CI, agente de revisão, skills, guia de entrega.
3. #3 `feat/agent-chat-ui` (base `chore/qualidade-ci`): painel do Assistente, cancelamento, revisão de segurança.

## Roteiro do vídeo de pitch (3 min)
1. (0:00) Problema: "Quem usa vários agentes de IA perde o controle de quem faz o quê."
2. (0:25) Demonstração: dois agentes em terminais no canvas; ligar um fio dá permissão de um falar com o outro.
3. (1:10) Assistente do workspace (`agent.loop`): pergunta sobre os arquivos; mostrar o log de cada ferramenta chamada.
4. (1:50) Segurança: um README malicioso tenta mandar vazar o `.env`; o agente só resume e o log mostra as ações recusadas.
4b. (2:10) Cancelar: perguntar algo longo e apertar Cancelar; o log mostra que o modelo parou de ser chamado (não é só a tela).
5. (2:30) Fechamento: custo zero (rodízio de modelos gratuitos: provado com modelos simulados e com a NVIDIA real), testes com mutação, instaladores para Windows e Linux (o macOS foi retirado por enquanto e será refeito).

**Fala do fechamento (sem exagero):** "O rodízio entre Gemini, Groq e NVIDIA está coberto por testes com servidor local; com modelo real eu mostro a NVIDIA rodando ao vivo."

## Roteiro da apresentação (7 min)
1. Dor e público (1 min). 2. Arquitetura: app, daemon, núcleo (1,5 min). 3. O loop do agente em código: `for`, ferramentas, limite, log (2 min). 4. Evals e prompt injection com mutação: mostrar um teste falhando quando a defesa é removida (2 min). 5. CI e histórico do Git (1 min). 6. Limites honestos e próximos passos (0,5 min).

## Formulário de entrega
Executável para baixar (Windows, com o Assistente): https://github.com/kauecalixto/CalixtoAI/releases/download/v0.1.2-traducao/Calixto-AI-Setup-0.1.0.exe

Repositório público (https://github.com/kauecalixto/calixto-ai-projeto-final), link do produto (página do instalador em https://github.com/kauecalixto/CalixtoAI/releases/tag/v0.1.2-traducao) e vídeo de pitch no YouTube (https://youtu.be/e3ZuP4_M1aU). Uma entrega por equipe.

## Limites (honestidade)
Os testes automatizados usam modelos simulados (servidor HTTP local). Modelo real com **prova no repositório**: só a NVIDIA, com o `eval:real` (12/12) e uma conversa real pelo painel do Assistente.

**Gemini e Groq:** o dono informa ter testado os dois por conta própria. Essa afirmação não foi reproduzida nem registrada aqui (não há saída de execução no repositório), então não é contada como resultado. Para registrar com prova: `GEMINI_API_KEY=... GROQ_API_KEY=... pnpm --filter @calixto/agents eval:real` e anexar a saída ao PR.

O painel do Assistente (botão "Assistente" na barra superior) chama o `agent.loop` pelo protocolo e permite cancelar a pergunta em andamento (`agent.cancel`); recarregar a tela também cancela.
