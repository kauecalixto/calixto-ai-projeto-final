# Calixto AI 

Plataforma desktop para Windows com canvas infinito, workspaces ilimitados, agentes de IA (CLIs em terminal e APIs), conexões visuais e QA automatizado. Código independente.

**Estado: Etapa A (fundação) praticamente concluída; falta o gerenciador de terminais (Etapa C) para fechar AC-004.4.** Existem o núcleo `@calixto/core` (workspaces, nós, conexões, log de eventos, migrações), o contrato `@calixto/protocol` (zod) e o daemon `@calixto/agents` (named pipe + token). O núcleo já tem cofre de segredos (DPAPI), backup com restauração e quarentena de banco corrompido. Há um app Electron mínimo (lista de workspaces, câmera por workspace, notas) com segurança testada em Electron real. Ainda **não há** terminais nem agentes.

## Baixar o executável (Windows)
- **Instalador atual (com o Assistente e o cancelamento):** [Calixto-AI-Setup-0.1.0.exe](https://github.com/kauecalixto/CalixtoAI/releases/download/v0.1.0-assistente/Calixto-AI-Setup-0.1.0.exe) (cerca de 175 MB) — página da versão: https://github.com/kauecalixto/CalixtoAI/releases/tag/v0.1.0-assistente
- SHA-256: `8761d584acf96960eef0e73683171f68d758357c002dd53a120eca01894af7d9`
- Gerado a partir da `main` deste repositório (commit `4ef32cd`, sem alterações locais). Para gerar você mesmo: `pnpm install`, `node apps/desktop/node_modules/electron/install.js` e `pnpm package:win` (saída em `dist/`).
- Só Windows. Há também um instalador antigo (29/10/2026, sem o Assistente) em https://github.com/kauecalixto/CalixtoAI.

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
