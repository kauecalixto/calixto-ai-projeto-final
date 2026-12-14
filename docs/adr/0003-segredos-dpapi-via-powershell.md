# ADR 0003 — Cofre de segredos: porta `Encryptor` + DPAPI via PowerShell

Data: 2026-10-21. Status: **aceito**. Complementa o `docs/architecture/target-state.md` (que citava `safeStorage`).

## Contexto
Quem chama as APIs de modelos é o `agents`, um processo Node comum, **não** o Electron. `safeStorage` só existe no processo principal do Electron, então não serve ao daemon. O modelo de ameaças exige que chaves de API nunca apareçam em texto puro, logs, exportações nem backups (T-06, AC-008.5).

## Decisão
1. O `core` define a porta `Encryptor { encrypt, decrypt }` e guarda **apenas texto cifrado** na tabela `secret`. O `core` nunca possui chave.
2. Implementação de produção no Windows: **DPAPI, escopo do usuário atual**, chamada pelo PowerShell que acompanha o Windows (`DpapiEncryptor`). O segredo trafega por **stdin** em base64, nunca em linha de comando; o script estático vai com `-EncodedCommand` e não contém segredo.
3. Testes usam um cifrador autenticado (AES-GCM, chave descartável) e um cifrador com marcador reconhecível; o DPAPI real também é testado no Windows.
4. A tabela `secret` é **excluída de backups e exportações**; depois de restaurar, o usuário redigita as chaves.
5. O log de eventos registra o **nome** do segredo e a ação, nunca o valor.

## Alternativas consideradas
- **Electron `safeStorage`:** inacessível ao daemon.
- **`keytar` / Credential Manager:** dependência nativa por versão de Node/Electron; risco de empacotamento, como o `better-sqlite3` do ADR 0002.
- **Addon nativo próprio para DPAPI:** exige toolchain C++ e assinatura; desproporcional agora.
- **Chave mestra em arquivo:** a chave ficaria ao lado do dado; derrota o propósito.

## Consequências
- **Custo:** cada operação sobe um PowerShell (centenas de ms). Aceitável para chaves de API; o daemon deve manter o valor decifrado em memória.
- **Limite de proteção:** DPAPI protege contra outros usuários e contra leitura offline do disco, **não** contra código executando como o mesmo usuário.
- **Portabilidade:** só Windows. Em outros sistemas `DpapiEncryptor` lança erro; outra implementação de `Encryptor` entra sem mexer no `core`.
- Backups não carregam chaves: restaurar exige reconfigurar provedores. Aceito para não espalhar texto cifrado atado a um usuário.
