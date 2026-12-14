import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createContext, openDatabase, type Context, type Encryptor, type Migration } from "../src/index.ts";

export interface TestStore {
  readonly ctx: Context;
  readonly dir: string;
  readonly path: string;
  cleanup(): void;
}

export function makeStore(migrations?: readonly Migration[]): TestStore {
  const dir = mkdtempSync(join(tmpdir(), "calixto-test-"));
  const path = join(dir, "test.db");
  const db = migrations ? openDatabase(path, migrations) : openDatabase(path);
  const ctx = createContext(db);
  return {
    ctx,
    dir,
    path,
    cleanup() {
      try {
        db.close();
      } catch {
        // already closed by the test
      }
      rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
    },
  };
}

export function makeTempDir(prefix = "calixto-test-"): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function removeDir(dir: string): void {
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
}

/** Authenticated cipher with a throwaway key: stands in for DPAPI in unit tests. Tampering makes decrypt throw. */
export class TestEncryptor implements Encryptor {
  readonly #key = randomBytes(32);
  encrypt(plain: Buffer): Buffer {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.#key, iv);
    const body = Buffer.concat([cipher.update(plain), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]);
  }
  decrypt(blob: Buffer): Buffer {
    const decipher = createDecipheriv("aes-256-gcm", this.#key, blob.subarray(0, 12));
    decipher.setAuthTag(blob.subarray(12, 28));
    return Buffer.concat([decipher.update(blob.subarray(28)), decipher.final()]);
  }
}

/** Every regular file under `dir` (recursive), including -wal/-shm sidecars. */
export function allFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...allFiles(full));
    else out.push(full);
  }
  return out;
}

/** Files under `dir` whose bytes contain `needle` as UTF-8, UTF-16LE or base64. */
export function filesContaining(dir: string, needle: string): string[] {
  const forms = [Buffer.from(needle, "utf8"), Buffer.from(needle, "utf16le"), Buffer.from(Buffer.from(needle, "utf8").toString("base64"), "utf8")];
  return allFiles(dir).filter((file) => {
    const bytes = readFileSync(file);
    return forms.some((form) => bytes.includes(form));
  });
}

/** Flips every bit of one byte. Written without `^=` because noUncheckedIndexedAccess types buf[i] as possibly undefined. */
export function flipByte(buf: Buffer, index: number): void {
  buf.writeUInt8(buf.readUInt8(index) ^ 0xff, index);
}

/** Cipher stand-in whose output contains a recognisable marker, to prove no ciphertext survives somewhere it should not. */
export class MarkerEncryptor implements Encryptor {
  static readonly MARKER = "CIPHERTEXT-MARKER-9f3a7c1e5b";
  encrypt(plain: Buffer): Buffer {
    return Buffer.concat([Buffer.from(MarkerEncryptor.MARKER), Buffer.from(plain).reverse()]);
  }
  decrypt(blob: Buffer): Buffer {
    return Buffer.from(blob.subarray(MarkerEncryptor.MARKER.length)).reverse();
  }
}
