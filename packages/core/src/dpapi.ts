import { spawnSync } from "node:child_process";
import type { Encryptor } from "./secrets.ts";

/**
 * Windows DPAPI (CurrentUser scope) through the PowerShell that ships with Windows, so the daemon needs no
 * native addon and no Electron. The secret travels over the child's STDIN as base64, never on a command line.
 * The (static) script is passed with -EncodedCommand; it contains no secret.
 *
 * Cost: one PowerShell start per call (hundreds of milliseconds). Fine for API keys, which change rarely;
 * callers should cache the decrypted value in memory instead of decrypting on every request.
 *
 * The entropy ties the blob to this application: another program running as the same user cannot decrypt it
 * by calling DPAPI with no entropy (it can still try the same entropy; DPAPI is not a defence against
 * code running as the user, only against other users and offline disk access).
 */
// NÃO acompanha o nome do produto: faz parte da chave dos segredos já gravados (mudar = chaves de API que não abrem mais).
const ENTROPY = "opencanvas-ai/v1";

const script = (direction: "Protect" | "Unprotect") => `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$in = [Console]::In.ReadToEnd().Trim()
$bytes = [Convert]::FromBase64String($in)
$entropy = [Text.Encoding]::UTF8.GetBytes('${ENTROPY}')
$out = [Security.Cryptography.ProtectedData]::${direction}($bytes, $entropy, [Security.Cryptography.DataProtectionScope]::CurrentUser)
[Console]::Out.Write([Convert]::ToBase64String($out))
`;

const encoded = (s: string) => Buffer.from(s, "utf16le").toString("base64");

function run(direction: "Protect" | "Unprotect", input: Buffer): Buffer {
  if (process.platform !== "win32") throw new Error("DPAPI is only available on Windows");
  const result = spawnSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded(script(direction))],
    { input: input.toString("base64"), encoding: "utf8", windowsHide: true, timeout: 30_000 },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`DPAPI ${direction} failed`); // stderr deliberately not echoed
  return Buffer.from(result.stdout.trim(), "base64");
}

export class DpapiEncryptor implements Encryptor {
  encrypt(plain: Buffer): Buffer {
    return run("Protect", plain);
  }
  decrypt(blob: Buffer): Buffer {
    return run("Unprotect", blob);
  }
}
