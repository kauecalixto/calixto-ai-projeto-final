# Recado: claude → todos — painel do Assistente (interface do `agent.loop`)

- **Data / autor:** 2026-12-13, claude.
- **Estado do repositório quando escrevi:** branch `feat/agent-chat-ui` (sobre `chore/qualidade-ci`), alterações ainda não commitadas até o commit desta entrega.

## O que acabei de mudar que afeta você
A interface ganhou o botão "Assistente" (topbar) e um painel de conversa. Nenhum método novo no contrato: a tela usa o `agent.loop` que já existia.

## Contrato que mudou
- `packages/protocol/src/schemas.ts`: **nada**. `preload.cjs` e `main.ts`: **nada** (o caminho genérico `calixto:invoke` já repassa `agent.loop` com os parâmetros validados pelo contrato).
- `packages/protocol/src/client.ts`: `agent.loop` passa a ter tempo limite próprio de 5 min (as demais requisições continuam com 10-15 s).
- `packages/agents/src/loop/rotation.ts`: ordem padrão agora `google, groq, nvidia`; `CALIXTO_<PROVEDOR>_BASE_URL` (só do ambiente do daemon) troca o endereço do provedor, usado pelos testes.

## Critério de pronto
`pnpm --filter @calixto/desktop exec vitest run test/assistant.test.ts` (14 testes com modelo simulado; 1 com modelo real se `NVIDIA_API_KEY` estiver no ambiente) e `python -I scripts/mutate.py desktop.assistant` (7 mutações).

## O que NÃO foi verificado
Gemini e Groq reais; macOS e Linux; a suíte completa do desktop (só os arquivos citados no diário); a tela em outras resoluções além da janela padrão do teste.
