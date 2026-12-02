/**
 * 浏览器版端口实现：KeyValueStore（localStorage）与 Clock。
 * 所有键加 "junshi:" 前缀，清空时只删本应用的数据。读写一律包 try/catch：
 * 隐私模式或存储被禁用时 localStorage 可能抛错。
 */
import type { Clock, KeyValueStore } from "@junshi/engine";

export const NAMESPACE = "junshi:";
/** 开发环境离线测试模式用的命名空间，和真实数据隔开，样例回复不会混进真实咨询记录。 */
export const OFFLINE_NAMESPACE = "junshi-offline:";

/** 只需要 Storage 的这几个方法，方便测试时传入内存实现。 */
export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

export class StorageUnavailableError extends Error {
  constructor(message = "本机存储不可用（可能处于隐私模式或存储已满）") {
    super(message);
    this.name = "StorageUnavailableError";
  }
}

function defaultStorage(): StorageLike | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

export class LocalKeyValueStore implements KeyValueStore {
  constructor(
    private readonly storage: StorageLike | undefined = defaultStorage(),
    private readonly namespace: string = NAMESPACE,
  ) {}

  async get<T>(key: string): Promise<T | undefined> {
    try {
      const raw = this.storage?.getItem(this.namespace + key);
      return raw == null ? undefined : (JSON.parse(raw) as T);
    } catch {
      // 读不到或内容损坏，当作不存在。
      return undefined;
    }
  }

  async set<T>(key: string, value: T): Promise<void> {
    if (!this.storage) throw new StorageUnavailableError();
    try {
      this.storage.setItem(this.namespace + key, JSON.stringify(value));
    } catch {
      throw new StorageUnavailableError();
    }
  }

  async delete(key: string): Promise<void> {
    try {
      this.storage?.removeItem(this.namespace + key);
    } catch {
      // 删除失败不影响使用。
    }
  }

  async keys(prefix: string): Promise<string[]> {
    const found: string[] = [];
    try {
      if (!this.storage) return found;
      for (let i = 0; i < this.storage.length; i++) {
        const full = this.storage.key(i);
        if (full?.startsWith(this.namespace + prefix)) found.push(full.slice(this.namespace.length));
      }
    } catch {
      // 同上
    }
    return found;
  }

  /** 删除本应用写入的全部键。 */
  async clearAll(): Promise<number> {
    const all = await this.keys("");
    for (const key of all) await this.delete(key);
    return all.length;
  }
}

export const browserClock: Clock = {
  now: () => new Date().toISOString(),
};

/** 生成本地 id，不依赖网络。 */
export function newId(prefix: string): string {
  const random =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  return `${prefix}_${random}`;
}
