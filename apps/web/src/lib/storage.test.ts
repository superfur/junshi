import { describe, expect, test } from "bun:test";
import { ModelError } from "@junshi/engine";
import { humanizeError } from "./errors.ts";
import { LocalKeyValueStore, OFFLINE_NAMESPACE, StorageUnavailableError, type StorageLike } from "./storage.ts";

class MapStorage implements StorageLike {
  readonly map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  key(i: number) {
    return [...this.map.keys()][i] ?? null;
  }
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
}

describe("LocalKeyValueStore", () => {
  test("读写、按前缀列键、只清本应用的键", async () => {
    const storage = new MapStorage();
    storage.setItem("other-app", "x");
    const store = new LocalKeyValueStore(storage);
    await store.set("contact:a", { id: "a", name: "小A" });
    await store.set("fact:1", { text: "t" });
    expect(await store.get("contact:a")).toEqual({ id: "a", name: "小A" });
    expect(await store.keys("contact:")).toEqual(["contact:a"]);
    expect(await store.clearAll()).toBe(2);
    expect(await store.keys("")).toEqual([]);
    expect(storage.getItem("other-app")).toBe("x");
  });

  test("内容损坏当作不存在；存储抛错时写入报可读错误", async () => {
    const storage = new MapStorage();
    storage.setItem("junshi:bad", "{not json");
    const store = new LocalKeyValueStore(storage);
    expect(await store.get("bad")).toBeUndefined();

    storage.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    await expect(store.set("k", 1)).rejects.toBeInstanceOf(StorageUnavailableError);
  });

  test("离线测试命名空间与真实数据互不可见，清空也互不影响", async () => {
    const storage = new MapStorage();
    const real = new LocalKeyValueStore(storage);
    const offline = new LocalKeyValueStore(storage, OFFLINE_NAMESPACE);
    await real.set("session:x", ["真实"]);
    await offline.set("session:x", ["样例"]);
    expect(await real.get("session:x")).toEqual(["真实"]);
    expect(await offline.get("session:x")).toEqual(["样例"]);
    expect(await offline.clearAll()).toBe(1);
    expect(await real.keys("")).toEqual(["session:x"]);
  });

  test("没有 localStorage 时读返回空、写报错", async () => {
    const store = new LocalKeyValueStore(undefined);
    expect(await store.get("x")).toBeUndefined();
    expect(await store.keys("")).toEqual([]);
    await expect(store.set("x", 1)).rejects.toBeInstanceOf(StorageUnavailableError);
  });
});

describe("humanizeError", () => {
  test("按 code 给人话，不回显原始对象", () => {
    expect(humanizeError(new ModelError("auth", "x")).title).toContain("密钥");
    expect(humanizeError(new ModelError("quota", "x", true))).toMatchObject({ retryable: true, code: "quota" });
    expect(humanizeError(new Error("聊天原文")).title).not.toContain("聊天原文");
  });
});
