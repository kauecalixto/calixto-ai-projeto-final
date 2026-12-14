// Confere o cofre de segredos do macOS/Linux com o chaveiro REAL do sistema: cifra e decifra um segredo e diz onde a chave-mestra ficou.
// No macOS (chaveiro funcionando) a chave NÃO pode ir para o arquivo de reserva. Uso: node scripts/ci-keychain-check.mjs
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { platformEncryptor } from "../packages/core/src/keyring.ts";

const dir = mkdtempSync(join(tmpdir(), "calixto-keychain-"));
let failed = false;
try {
  const enc = platformEncryptor(dir);
  const blob = enc.encrypt(Buffer.from("segredo-de-teste-123"));
  const back = platformEncryptor(dir).decrypt(blob).toString(); // outra instância: a chave vem do chaveiro/arquivo, não da memória
  const inFile = existsSync(join(dir, "secret.key"));
  console.log(`- cifrar/decifrar: ${back === "segredo-de-teste-123" ? "ok" : "FALHOU"}`);
  console.log(`- chave-mestra no arquivo de reserva: ${inFile ? "sim (o chaveiro do sistema não foi usado)" : "não (ficou no chaveiro do sistema)"}`);
  if (back !== "segredo-de-teste-123") failed = true;
  if (process.platform === "darwin" && inFile) failed = true;
  if (process.platform === "darwin") spawnSync("security", ["delete-generic-password", "-s", "calixto-ai", "-a", "master-key"]); // limpa o item do teste
} catch (error) {
  failed = true;
  console.log(`- ERRO: ${error instanceof Error ? error.message : error}`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
