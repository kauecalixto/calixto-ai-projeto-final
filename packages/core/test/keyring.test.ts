import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { KeyedEncryptor, chainKeyStore, fileKeyStore, macKeychainKeyStore, platformEncryptor, secretToolKeyStore, type KeyStore, type Run } from "../src/index.ts";

const SECRET = "SENTINEL-sk-ant-api03-Zq8vN2mXk4Lp7RtYb1HcWd9JfGs5UaEo";
const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "calixto-keyring-"));
  dirs.push(d);
  return d;
};
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const memoryStore = (): KeyStore & { key?: Buffer } => {
  const s: KeyStore & { key?: Buffer } = {
    label: "memory",
    get: () => s.key,
    set: (k) => {
      s.key = k;
    },
  };
  return s;
};

describe("cofre de segredos do macOS/Linux (AES-256-GCM + chave-mestra)", () => {
  it("cifra e decifra, e o texto cifrado não contém o segredo", () => {
    const enc = new KeyedEncryptor(memoryStore());
    const blob = enc.encrypt(Buffer.from(SECRET));
    expect(blob.includes(Buffer.from(SECRET))).toBe(false);
    expect(enc.decrypt(blob).toString()).toBe(SECRET);
  });

  it("cada cifragem usa um iv novo (o mesmo segredo não dá o mesmo texto cifrado)", () => {
    const enc = new KeyedEncryptor(memoryStore());
    expect(enc.encrypt(Buffer.from("x")).equals(enc.encrypt(Buffer.from("x")))).toBe(false);
  });

  it("detecta adulteração em qualquer parte do blob", () => {
    const enc = new KeyedEncryptor(memoryStore());
    const blob = enc.encrypt(Buffer.from(SECRET));
    for (const i of [0, 5, 14, 20, blob.length - 1]) {
      const bad = Buffer.from(blob);
      bad[i] = bad[i]! ^ 0xff;
      expect(() => enc.decrypt(bad), `byte ${i}`).toThrow();
    }
    expect(() => enc.decrypt(blob.subarray(0, 10))).toThrow();
  });

  it("uma chave-mestra diferente não abre o blob", () => {
    const blob = new KeyedEncryptor(memoryStore()).encrypt(Buffer.from(SECRET));
    expect(() => new KeyedEncryptor(memoryStore()).decrypt(blob)).toThrow();
  });

  it("decifrar sem chave-mestra falha em vez de inventar uma chave nova", () => {
    const store = memoryStore();
    const blob = new KeyedEncryptor(memoryStore()).encrypt(Buffer.from("x"));
    expect(() => new KeyedEncryptor(store).decrypt(blob)).toThrow(/não encontrada/);
    expect(store.key).toBeUndefined();
  });

  it("o arquivo de reserva guarda a chave e sobrevive entre instâncias (reiniciar o app não perde os segredos)", () => {
    const dir = tmp();
    const blob = platformEncryptor(dir, "linux", () => ({ status: 1, stdout: "", error: undefined })).encrypt(Buffer.from(SECRET));
    const again = platformEncryptor(dir, "linux", () => ({ status: 1, stdout: "", error: undefined }));
    expect(again.decrypt(blob).toString()).toBe(SECRET);
    const keyFile = join(dir, "secret.key");
    expect(readFileSync(keyFile, "utf8")).toMatch(/^[0-9a-f]{64}$/);
    if (process.platform !== "win32") expect(statSync(keyFile).mode & 0o077).toBe(0); // só o dono
  });

  it("o arquivo da chave não contém nenhum segredo", () => {
    const dir = tmp();
    platformEncryptor(dir, "darwin", () => ({ status: 1, stdout: "", error: undefined })).encrypt(Buffer.from(SECRET));
    expect(readFileSync(join(dir, "secret.key"), "utf8").includes(SECRET)).toBe(false);
  });

  it("chaveiro do sistema primeiro; se ele falha, cai no arquivo", () => {
    const dir = tmp();
    const broken: KeyStore = {
      label: "quebrado",
      get() {
        throw new Error("indisponível");
      },
      set() {
        throw new Error("indisponível");
      },
    };
    const chain = chainKeyStore([broken, fileKeyStore(join(dir, "secret.key"))]);
    const key = Buffer.alloc(32, 7);
    chain.set(key);
    expect(chain.get()?.equals(key)).toBe(true);
    expect(() => chainKeyStore([broken]).set(key)).toThrow("indisponível");
  });

  it("macOS: usa o `security` do Keychain e reconhece 'item não encontrado'", () => {
    const calls: string[][] = [];
    let stored = "";
    const run: Run = (file, args) => {
      calls.push([file, ...args]);
      if (args[0] === "find-generic-password") return stored ? { status: 0, stdout: stored + "\n", error: undefined } : { status: 44, stdout: "", error: undefined };
      stored = args[args.indexOf("-w") + 1]!;
      return { status: 0, stdout: "", error: undefined };
    };
    const store = macKeychainKeyStore(run);
    expect(store.get()).toBeUndefined();
    const key = Buffer.alloc(32, 9);
    store.set(key);
    expect(store.get()?.equals(key)).toBe(true);
    expect(calls.every((c) => c[0] === "security")).toBe(true);
    expect(calls.some((c) => c.includes("add-generic-password") && c.includes("-U"))).toBe(true);
  });

  it("Linux: o `secret-tool` recebe a chave pela entrada padrão, nunca pelos argumentos", () => {
    let stdin: string | undefined;
    let argv: string[] = [];
    const run: Run = (_file, args, input) => {
      if (args[0] === "store") {
        argv = args;
        stdin = input;
      }
      return { status: 0, stdout: "", error: undefined };
    };
    const key = Buffer.alloc(32, 5);
    secretToolKeyStore(run).set(key);
    expect(stdin).toBe(key.toString("hex"));
    expect(argv.join(" ").includes(key.toString("hex"))).toBe(false);
  });

  it("macOS/Linux: com o chaveiro funcionando, a chave NÃO vai para o arquivo", () => {
    const dir = tmp();
    let stored = "";
    const run: Run = (_f, args, input) => {
      if (args[0] === "find-generic-password") return stored ? { status: 0, stdout: stored, error: undefined } : { status: 44, stdout: "", error: undefined };
      stored = args[args.indexOf("-w") + 1] ?? input ?? "";
      return { status: 0, stdout: "", error: undefined };
    };
    const enc = platformEncryptor(dir, "darwin", run);
    const blob = enc.encrypt(Buffer.from(SECRET));
    expect(() => readFileSync(join(dir, "secret.key"))).toThrow();
    expect(platformEncryptor(dir, "darwin", run).decrypt(blob).toString()).toBe(SECRET);
  });
});
