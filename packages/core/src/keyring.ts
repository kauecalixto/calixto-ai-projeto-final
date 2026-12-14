import { spawnSync } from "node:child_process";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Encryptor } from "./secrets.ts";

/**
 * Cofre de segredos para macOS e Linux (no Windows o cofre é o DPAPI, em dpapi.ts).
 *
 * Os segredos são cifrados com AES-256-GCM por uma chave-mestra de 32 bytes. A chave-mestra fica no chaveiro do sistema
 * quando existe um (Keychain no macOS, libsecret/`secret-tool` no Linux); sem chaveiro, num arquivo só do usuário (modo 0600)
 * na pasta de dados. O arquivo protege contra outros usuários da máquina e contra quem só copia o banco, mas NÃO contra um
 * programa rodando como o mesmo usuário (o chaveiro também não protege disso sem pedir permissão a cada leitura).
 */

/** Onde a chave-mestra é guardada. `get` devolve `undefined` quando ainda não existe; ambos podem lançar erro. */
export interface KeyStore {
  readonly label: string;
  get(): Buffer | undefined;
  set(key: Buffer): void;
}

const SERVICE = "calixto-ai";
const ACCOUNT = "master-key";
const AAD = Buffer.from("calixto-ai/secret/v1");
const VERSION = 1;
const KEY_BYTES = 32;

export class KeyedEncryptor implements Encryptor {
  readonly #store: KeyStore;
  #key: Buffer | undefined;

  constructor(store: KeyStore) {
    this.#store = store;
  }

  #masterKey(create: boolean): Buffer {
    if (this.#key) return this.#key;
    let key = this.#store.get();
    if (key !== undefined && key.length !== KEY_BYTES) throw new Error("chave-mestra do cofre inválida");
    if (key === undefined) {
      if (!create) throw new Error("chave-mestra do cofre não encontrada");
      key = randomBytes(KEY_BYTES);
      this.#store.set(key);
    }
    this.#key = key;
    return key;
  }

  /** Formato: versão (1 byte) | iv (12) | tag (16) | texto cifrado. */
  encrypt(plain: Buffer): Buffer {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.#masterKey(true), iv);
    cipher.setAAD(AAD);
    const body = Buffer.concat([cipher.update(plain), cipher.final()]);
    return Buffer.concat([Buffer.from([VERSION]), iv, cipher.getAuthTag(), body]);
  }

  decrypt(blob: Buffer): Buffer {
    if (blob.length < 1 + 12 + 16 || blob[0] !== VERSION) throw new Error("segredo em formato desconhecido");
    const decipher = createDecipheriv("aes-256-gcm", this.#masterKey(false), blob.subarray(1, 13));
    decipher.setAAD(AAD);
    decipher.setAuthTag(blob.subarray(13, 29));
    return Buffer.concat([decipher.update(blob.subarray(29)), decipher.final()]); // lança se foi adulterado
  }
}

/** Arquivo só do usuário (0600). */
export function fileKeyStore(path: string): KeyStore {
  return {
    label: "file",
    get() {
      if (!existsSync(path)) return undefined;
      return Buffer.from(readFileSync(path, "utf8").trim(), "hex");
    },
    set(key) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, key.toString("hex"), { mode: 0o600 });
      chmodSync(path, 0o600);
    },
  };
}

export interface RunResult {
  status: number | null;
  stdout: string;
  error?: Error | undefined;
}
export type Run = (file: string, args: string[], input?: string) => RunResult;

const defaultRun: Run = (file, args, input) => spawnSync(file, args, { input, encoding: "utf8", timeout: 15_000, windowsHide: true });

/** Keychain do macOS, pelo utilitário `security` que acompanha o sistema. */
export function macKeychainKeyStore(run: Run = defaultRun): KeyStore {
  return {
    label: "macos-keychain",
    get() {
      const r = run("security", ["find-generic-password", "-s", SERVICE, "-a", ACCOUNT, "-w"]);
      if (r.error) throw r.error;
      if (r.status === 44) return undefined; // "item não encontrado"
      if (r.status !== 0) throw new Error("não foi possível ler o Keychain");
      return Buffer.from(r.stdout.trim(), "hex");
    },
    set(key) {
      // -U atualiza se já existir. A chave vai na linha de comando por um instante (limitação do `security`).
      const r = run("security", ["add-generic-password", "-U", "-s", SERVICE, "-a", ACCOUNT, "-w", key.toString("hex")]);
      if (r.error) throw r.error;
      if (r.status !== 0) throw new Error("não foi possível gravar no Keychain");
    },
  };
}

/** libsecret (GNOME Keyring, KWallet) pelo `secret-tool`; a chave viaja pela entrada padrão, nunca pela linha de comando. */
export function secretToolKeyStore(run: Run = defaultRun): KeyStore {
  return {
    label: "libsecret",
    get() {
      const r = run("secret-tool", ["lookup", "service", SERVICE, "account", ACCOUNT]);
      if (r.error) throw r.error;
      if (r.status !== 0 || r.stdout.trim() === "") return undefined; // sem item (ou chaveiro trancado, que `set` vai acusar)
      return Buffer.from(r.stdout.trim(), "hex");
    },
    set(key) {
      const r = run("secret-tool", ["store", "--label=Calixto AI", "service", SERVICE, "account", ACCOUNT], key.toString("hex"));
      if (r.error) throw r.error;
      if (r.status !== 0) throw new Error("não foi possível gravar no chaveiro (libsecret)");
    },
  };
}

/**
 * Tenta cada cofre em ordem. `get` devolve a primeira chave encontrada (um cofre que falha é pulado);
 * `set` grava no primeiro que aceitar. Assim, sem chaveiro no sistema, cai no arquivo.
 */
export function chainKeyStore(stores: KeyStore[]): KeyStore {
  return {
    label: stores.map((s) => s.label).join("|"),
    get() {
      for (const s of stores) {
        try {
          const key = s.get();
          if (key !== undefined) return key;
        } catch {
          // este cofre não está disponível: tenta o próximo
        }
      }
      return undefined;
    },
    set(key) {
      let last: unknown = new Error("nenhum cofre disponível");
      for (const s of stores) {
        try {
          s.set(key);
          return;
        } catch (err) {
          last = err;
        }
      }
      throw last;
    },
  };
}

/** O cofre certo para o sistema (macOS e Linux). `dataDir` é onde fica o arquivo de reserva. */
export function platformEncryptor(dataDir: string, platform: NodeJS.Platform = process.platform, run: Run = defaultRun): KeyedEncryptor {
  const file = fileKeyStore(join(dataDir, "secret.key"));
  const stores = platform === "darwin" ? [macKeychainKeyStore(run), file] : platform === "linux" ? [secretToolKeyStore(run), file] : [file];
  return new KeyedEncryptor(chainKeyStore(stores));
}
