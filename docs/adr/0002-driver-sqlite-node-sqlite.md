# ADR 0002 — Driver SQLite: `node:sqlite`

Data: 2026-10-21. Status: **aceito**. Resolve a pendência do ADR 0001 (decisão 3).

## Contexto
O ADR 0001 deixou aberto: `node:sqlite` se o Node do Electron suportar, senão `better-sqlite3`.

## Evidência (ver `docs/testing/spikes-etapa-a.md`)
- Electron 45.0.0 embute Node 24.22.0 e `require('node:sqlite')` funciona (S-4).
- WAL e `integrity_check` funcionam (S-3).
- 100 `SIGKILL`s sem corrupção nem transação rasgada (`etapa-a-resultados.md`).

## Decisão
Usar `node:sqlite` (módulo embutido), sem dependência nativa extra.

## Alternativas
- `better-sqlite3`: API estável e rápida, mas exige binário nativo por versão de Electron (risco de build/empacotamento no Windows).

## Consequências
- **Risco:** a API é marcada *experimental* (emite `ExperimentalWarning`).
- **Mitigação:** (1) todo acesso fica em `packages/core` atrás de `Db`/funções de repositório, então trocar de driver é local; (2) fixar versões de Electron e Node; (3) testes de migração, integridade e crash rodam na CI a cada atualização; (4) reavaliar quando o módulo sair de experimental.
- Sem dependência de compilador C++ para o banco.
