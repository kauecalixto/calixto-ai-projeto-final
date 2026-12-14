# Calixto AI 

Plataforma desktop para Windows com canvas infinito, workspaces ilimitados, agentes de IA (CLIs em terminal e APIs), conexões visuais e QA automatizado. Código independente.

**Estado: Etapa A (fundação) praticamente concluída; falta o gerenciador de terminais (Etapa C) para fechar AC-004.4.** Existem o núcleo `@calixto/core` (workspaces, nós, conexões, log de eventos, migrações), o contrato `@calixto/protocol` (zod) e o daemon `@calixto/agents` (named pipe + token). O núcleo já tem cofre de segredos (DPAPI), backup com restauração e quarentena de banco corrompido. Há um app Electron mínimo (lista de workspaces, câmera por workspace, notas) com segurança testada em Electron real. Ainda **não há** terminais nem agentes.

## Baixar o executável (Windows)
- **Instalador:** [Calixto-AI-Setup.exe](https://github.com/kauecalixto/CalixtoAI/raw/main/Calixto-AI-Setup.exe) (cerca de 175 MB) — página do download: https://github.com/kauecalixto/CalixtoAI
- **Atenção:** esse instalador público é o build de 29/10/2026, **anterior** ao Assistente (`agent.loop`) e ao cancelamento. Para ter o app com essas funções, gere o instalador do código deste repositório: `pnpm install` e `pnpm package:win` (saída em `dist/`).

## Documentação
- `docs/architecture/` — estado atual e arquitetura-alvo.
- `docs/spec/` — requisitos e critérios de aceitação.
- `docs/security/threat-model.md` — modelo de ameaças.
- `docs/adr/` — decisões de arquitetura.
- `docs/testing/` — resultados reais de spikes e testes.
- `docs/roadmap.md` — etapas, dependências e riscos.

## Rodar
Requisitos: Windows, Node ≥ 24.14, pnpm ≥ 11.
```
pnpm install
node apps/desktop/node_modules/electron/install.js   # o pnpm 11 não executa o postinstall do Electron
pnpm --filter @calixto/desktop start               # abre o aplicativo
```

## Rodar os testes
```
pnpm -r typecheck
pnpm -r test
CRASH_ITERATIONS=100 pnpm --filter @calixto/core exec vitest run test/crash.test.ts
python -I scripts/mutate.py   # remove uma defesa por vez e exige que algum teste falhe
```
