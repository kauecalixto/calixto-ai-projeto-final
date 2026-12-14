# Instalador gráfico do Calixto AI (Windows)

**Estado:** em validação (build de desenvolvimento). Não é versão estável. O instalador antigo (IExpress + PowerShell) continua sendo gerado ao lado, até este ser validado.

## Peças (fato, do código)
| Peça | Onde | O que faz |
|---|---|---|
| `Setup.exe` nativo | `scripts/installer/SetupStub.cs` (C# 5, compilado com o `csc.exe` do Windows por `build-stub.mjs`) | tela de preparo, confere o SHA-256 do payload, extrai numa pasta temporária, abre o assistente, apaga o temporário. Também: `--close-app`, `--register` e o `Uninstall.exe` |
| Payload | `scripts/installer/make-installer.mjs` | app inteiro + `manifest.json` (SHA-256 e tamanho de cada arquivo) + `Uninstall.exe`, em zip anexado ao `.exe` com rodapé `[sha256][tamanho][CALIXTOSETUP1]` |
| Assistente | `apps/desktop/src/installer/*` e `renderer/installer/*` | `Calixto.exe --installer --payload <pasta>`: 6 telas, cópia conferida, atalhos, registro. O perfil do Chromium fica numa pasta temporária (não toca nos dados do usuário) |
| Núcleo | `apps/desktop/src/installer/core.ts` | verificação da pasta (permissão, espaço, pasta alheia), cópia transacional com SHA-256 por arquivo, troca com reversão |

## Versão
O usuário vê **só a versão do programa (`0.1.0`)**: nome do instalador (`Calixto-AI-Installer-0.1.0.exe`), Propriedades do arquivo, "Aplicativos e recursos" e a trilha do assistente. O build exato (data, commit, `dirty`) fica no `BUILD-INFO.json` do app (`buildId`, `commit`, `dirty`, `channel`, `commitCount`, `builtAt`) e nos logs, para rastreio; dois builds diferentes podem ter a mesma `version`, e o `commit` os distingue. O canal continua `dev` (o `release` é a declaração de versão de lançamento e não foi usado).

## Fluxo de instalação transacional
1. copia tudo para `<destino>.new`, conferindo o SHA-256 de cada arquivo; 2. renomeia o destino atual para `<destino>.old` e `.new` para o destino; 3. apaga `.old`. Falha antes do passo 2 só apaga `.new`; falha no passo 2 restaura `.old`.

O instalador **recusa** trocar um Calixto que está rodando: no Windows dá para renomear a pasta de um executável em uso, e a versão antiga ficaria rodando de dentro do `.old`, que nunca mais poderia ser apagado.

## Modo silencioso (automação e testes)
`Setup.exe /S /D=<pasta> [/NOLAUNCH] [/NODESKTOP] [/NOSTART]` e `Uninstall.exe /S [--remove-data]`.

Códigos de saída: 0 ok, 3 cancelado, 20 instalador danificado, 21 falha ao extrair, 30 sem espaço, 31 sem permissão, 32 app aberto, 33 arquivos em uso, 34 falha de cópia, 35 integridade, 36 falha na atualização, 37 incompleta, 38 pasta inválida, 39 pasta não vazia.

Variáveis (testes): `CALIXTO_INSTALL_DIR`, `CALIXTO_SHORTCUT_DIR`, `CALIXTO_REG_SUBKEY`, `CALIXTO_CLOSE_WAIT_MS`, `CALIXTO_NO_LAUNCH`, `CALIXTO_SETUP_LOG`.

## Logs
`%LOCALAPPDATA%\Calixto AI\installer-logs\installer-*.log` (os 10 mais recentes). O usuário comum só vê mensagens em linguagem simples; o detalhe técnico vai para esse arquivo.

## Desinstalação
Registrado em `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\CalixtoAI` (sem administrador). O `Uninstall.exe` roda de uma cópia em `%TEMP%`, remove programa, atalhos e registro e **mantém os dados** (`%APPDATA%\calixto-ai`, `@calixto`, `@opencanvas`), a menos que o usuário marque a opção de apagá-los.

## Idiomas (automático, pelo Windows)
Idiomas: português (Brasil), inglês, espanhol, francês, alemão, italiano, japonês e chinês simplificado. O idioma vem do **idioma de exibição do Windows** (nunca do que está configurado dentro do Calixto AI), sem internet: o executável nativo lê `CultureInfo.CurrentUICulture` e o assistente lê `app.getPreferredSystemLanguages()`, na ordem de preferência. Idioma sem tradução cai no inglês. Chinês tradicional (zh-TW, zh-HK, zh-MO, zh-Hant) **não** usa o simplificado.

Duas metades, cada uma com um arquivo por idioma:
- **assistente:** `apps/desktop/renderer/installer/locales/<código>.js` (telas, botões, termos, pasta, opções, progresso, erros, conclusão, atalho);
- **executável nativo:** `scripts/installer/locales/<código>.lang`, embutido no `.exe` como recurso `lang.<código>` (tela de preparo, desinstalador, mensagens de erro do preparo).

O HTML não tem texto próprio (só a marca "Calixto AI" e o número do progresso). O inglês é a base: uma chave que faltar num idioma aparece em inglês, nunca vazia.

**Como acrescentar um idioma** (ex.: `ko`): crie `locales/ko.js` (copie `en.js`) e `scripts/installer/locales/ko.lang` (copie `en.lang`), traduza, mantendo os `{marcadores}` e as mesmas chaves. As listas de idiomas vêm das pastas (nada a registrar em código). `installer-i18n.test.ts` confere chaves, marcadores, tamanho das listas, caracteres quebrados e falta de tradução; só o teste de "lista de idiomas esperada" precisa ganhar o código novo.

Opções de suporte e teste: `/LANG=xx` (pedido explícito, vence o Windows), `CALIXTO_SETUP_LANG`, `CALIXTO_SETUP_UICULTURE` (simula o idioma do Windows).

## Layout (resoluções e escalas)
A janela é dimensionada pela **área de trabalho do Windows em pixels lógicos** (resolução / escala, sem a barra de tarefas), com teto 960 x 680, piso e margem; é redimensionável a partir de um mínimo que depende do conteúdo. Só a área de conteúdo rola; o rodapé (botões) e o aceite dos termos ficam sempre à vista; em alturas pequenas os espaços diminuem (e a ilustração some), mas **fontes e elementos não**. `installer-layout.test.ts` mede 1280x720, 1366x768 e 1920x1080 a 100%, 125% e 150% (e o menor tamanho em pt, de, ja e zh, em todas as etapas): nada cortado, rodapé e botões inteiros e não cobertos, nós e fios da trilha alinhados. Lição: a grade com `1fr` e um item sem `overflow` cresce com o conteúdo e empurra o rodapé para fora da janela; as defesas são redundantes entre si, por isso o teste de mutação recria o defeito original (grade `1fr` + conteúdo sem `overflow`).

## Pendências conhecidas (hipótese ou decisão em aberto)
- Sem assinatura digital: o SmartScreen avisará. O formato foi pensado para assinar o `.exe` pronto.
- Termos de uso: o texto atual é provisório (build de validação); o texto jurídico definitivo precisa ser fornecido pelo dono.
- As traduções para es, fr, de, it, ja e zh foram escritas por mim e **não passaram por revisão de falante nativo** (o termo jurídico e os textos de erro merecem revisão).
- Os logs técnicos ficam em português/inglês, não traduzidos (são para o suporte).
- Só Windows 10/11 de 64 bits.
