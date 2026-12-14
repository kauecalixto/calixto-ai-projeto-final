# ADR 0004 — Electron 44.7.2 e política contra versões recém-publicadas

Data: 2026-10-21. Status: **aceito**. Corrige o ADR 0001/0002, que mencionavam o Electron 45 (testado só em spike).

## Contexto
Os spikes (S-4, S-5) rodaram no Electron **45.0.0**. Ao instalar no app, o pnpm 11 **adicionou sozinho** `minimumReleaseAgeExclude: electron@45.0.0` ao `pnpm-workspace.yaml`. Isso é a trava de cadeia de suprimentos do pnpm (bloqueia versões muito novas) sendo contornada em silêncio. Consultei as datas de publicação: o 45.0.0 saiu em **2026-10-21 às 06:03 UTC**, poucas horas antes, e é um major novo, sem nenhuma versão com mais de um dia.

## Decisão
1. Fixar **Electron 44.7.2** (exato, sem `^`): publicado há 8 dias, Node 24.21.0 embutido (suficiente para `node:sqlite`), numa linha de versão com 58 dias.
2. **Remover** a exceção `minimumReleaseAgeExclude` do `pnpm-workspace.yaml`. O lockfile passa a ser aceito pela política padrão do pnpm.
3. **Política:** dependências diretas só em versões com **pelo menos 7 dias** de publicação. Uma exceção exige ADR próprio dizendo por quê (por exemplo, correção de segurança já explorada). Mudanças que o gerenciador de pacotes faz sozinho em arquivos de configuração de segurança são revisadas, não aceitas.
4. Os spikes foram **refeitos** no 44.7.2 (Node 24.21.0, `node:sqlite` presente, `agents` roda sob `ELECTRON_RUN_AS_NODE`) e a suíte E2E inteira roda nessa versão.

## Alternativas
- Manter o 45.0.0 com a exceção: aceitaria um major com horas de vida (sem tempo para a comunidade achar regressões) e abriria o precedente de silenciar a trava.
- 43.7.11 (Node 24.21.0): também serviria; escolhi a 44 por ser a linha mais nova com versão madura.

## Consequências
- O Chromium embutido tem uma semana de idade. Para **distribuição** o ciclo de atualização precisa ser definido (Etapa F); em desenvolvimento é aceitável.
- O `postinstall` do Electron **não baixa o binário** sob o pnpm 11 (scripts de build bloqueados). O passo `node node_modules/electron/install.js` fica documentado; a instalação limpa precisa dele.
- O Electron 45 será reavaliado quando tiver 7 dias.
