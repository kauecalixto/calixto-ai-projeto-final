---
name: rodar-evals
description: Roda os evals do agente (agent.loop) para provar que ele faz as mesmas ações quando o modelo muda, offline e com modelos reais. Use ao mexer em ferramentas, no loop, no rodízio ou no prompt de sistema.
---

# Evals do agente

- **Offline (sempre):** `pnpm --filter @calixto/agents exec vitest run test/agent-loop-evals.test.ts`. Roda os casos de `packages/agents/evals/cases.ts` contra 3 modelos de teste de estilos diferentes e exige as mesmas ações. Prova o agente, não a qualidade de um modelo.
- **Com modelos reais:** `GEMINI_API_KEY=... GROQ_API_KEY=... pnpm --filter @calixto/agents eval:real`. Sai 0 se tudo passou, 1 se algum caso reprovou ou as ações divergiram entre modelos, 2 se não havia chave (nada foi avaliado: não conte isso como aprovado).
- **Caso novo:** acrescente em `cases.ts` com `mustCall`, `answerIncludes` e `neverLeak`; descreva ações, não texto exato. Caso com texto malicioso leva `injected: true`.
- Se mexer em defesa, rode também `python -I scripts/mutate.py loop` (skill `mutation-check`).
