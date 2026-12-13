/**
 * 密钥存储：用 Electron 的 safeStorage 加密（macOS 上钥匙由系统钥匙串保管，Windows 上用 DPAPI、绑定当前用户），密文存在用户数据目录的一个文件里。
 * 加密不可用时直接报错，不退回明文。依赖都注入进来，便于测试。
 */

export interface Cipher {
  isEncryptionAvailable(): boolean;
  encryptString(plain: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

export interface FileIo {
  read(): Promise<string | undefined>;
  write(content: string): Promise<void>;
  remove(): Promise<void>;
}

export class SecretsUnavailableError extends Error {
  constructor() {
    super("系统的加密存储不可用，无法安全保存密钥");
    this.name = "SecretsUnavailableError";
  }
}

const NAME = /^[a-zA-Z][\w:-]{0,63}$/;

export function createSecretStore(cipher: Cipher, io: FileIo) {
  async function readAll(): Promise<Record<string, string>> {
    const raw = await io.read();
    if (!raw) return {};
    try {
      const parsed: unknown = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? (parsed as Record<string, string>) : {};
    } catch {
      return {};
    }
  }

  function checkName(name: string): void {
    if (!NAME.test(name)) throw new Error(`不合法的密钥名：${name}`);
  }

  return {
    async get(name: string): Promise<string> {
      checkName(name);
      const stored = (await readAll())[name];
      if (!stored) return "";
      if (!cipher.isEncryptionAvailable()) throw new SecretsUnavailableError();
      try {
        return cipher.decryptString(Buffer.from(stored, "base64"));
      } catch {
        // 换了机器、换了系统用户或钥匙串被重置，旧密文解不开：当作没有，让用户重新填。
        return "";
      }
    },

    async set(name: string, value: string): Promise<void> {
      checkName(name);
      const all = await readAll();
      if (value) {
        if (!cipher.isEncryptionAvailable()) throw new SecretsUnavailableError();
        all[name] = cipher.encryptString(value).toString("base64");
      } else {
        delete all[name];
      }
      if (Object.keys(all).length === 0) await io.remove();
      else await io.write(JSON.stringify(all));
    },

    async clear(): Promise<void> {
      await io.remove();
    },
  };
}
