import { describe, expect, test } from "bun:test";
import { createSecretStore, SecretsUnavailableError, type Cipher, type FileIo } from "./secrets.ts";

/** 假加密：反转字节，只为验证“存的是密文、读回是原文”。 */
function fakeCipher(available = true): Cipher {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (plain) => Buffer.from(plain, "utf8").reverse(),
    decryptString: (encrypted) => Buffer.from(encrypted).reverse().toString("utf8"),
  };
}

function memoryIo() {
  const state: { content: string | undefined } = { content: undefined };
  const io: FileIo = {
    read: async () => state.content,
    write: async (content) => {
      state.content = content;
    },
    remove: async () => {
      state.content = undefined;
    },
  };
  return { io, state };
}

describe("createSecretStore", () => {
  test("存进去的是密文，读回来是原文", async () => {
    const { io, state } = memoryIo();
    const store = createSecretStore(fakeCipher(), io);
    await store.set("apiKey", "sk-test-123");
    expect(state.content).not.toContain("sk-test-123");
    expect(await store.get("apiKey")).toBe("sk-test-123");
  });

  test("空值表示删除，删光后文件也删掉", async () => {
    const { io, state } = memoryIo();
    const store = createSecretStore(fakeCipher(), io);
    await store.set("apiKey", "a");
    await store.set("apiKey", "");
    expect(await store.get("apiKey")).toBe("");
    expect(state.content).toBeUndefined();
  });

  test("clear 删除全部", async () => {
    const { io } = memoryIo();
    const store = createSecretStore(fakeCipher(), io);
    await store.set("apiKey", "a");
    await store.set("visionApiKey", "b");
    await store.clear();
    expect(await store.get("apiKey")).toBe("");
    expect(await store.get("visionApiKey")).toBe("");
  });

  test("加密不可用时报错，不存明文", async () => {
    const { io, state } = memoryIo();
    const store = createSecretStore(fakeCipher(false), io);
    expect(store.set("apiKey", "a")).rejects.toBeInstanceOf(SecretsUnavailableError);
    expect(state.content).toBeUndefined();
  });

  test("解不开的旧密文当作没有", async () => {
    const { io } = memoryIo();
    const broken: Cipher = {
      ...fakeCipher(),
      decryptString: () => {
        throw new Error("bad");
      },
    };
    await createSecretStore(fakeCipher(), io).set("apiKey", "a");
    expect(await createSecretStore(broken, io).get("apiKey")).toBe("");
  });

  test("拒绝不合法的名字", async () => {
    const { io } = memoryIo();
    const store = createSecretStore(fakeCipher(), io);
    expect(store.get("../x")).rejects.toThrow();
  });

  test("文件损坏时当作空", async () => {
    const { io, state } = memoryIo();
    state.content = "{不是 JSON";
    expect(await createSecretStore(fakeCipher(), io).get("apiKey")).toBe("");
  });
});
