// 任务卡 T08（docs/TASKS.md）。本文件由该任务的实现者负责；签名是契约，不要改。
import type { ContactProfile, MemoryFact, ProfileStore } from "../contracts/modules.ts";
import type { Clock, KeyValueStore } from "../contracts/ports.ts";

/** 每个对象最多保留的事实条数，超出时删最旧的。 */
export const MAX_FACTS_PER_CONTACT = 200;

const CONTACT_PREFIX = "contact:";
const FACT_PREFIX = "fact:";

/**
 * 存进 KeyValueStore 的事实记录。比契约里的 MemoryFact 多一个 seq：
 * 同一对象内单调递增的写入序号，用于 at 相同时区分先后。对外返回前会去掉。
 */
interface StoredFact extends MemoryFact {
  seq: number;
}

const contactKey = (id: string) => `${CONTACT_PREFIX}${id}`;
const factKey = (id: string) => `${FACT_PREFIX}${id}`;

/** 新的在前：先比记录时间，再比写入序号。 */
function newestFirst(a: StoredFact, b: StoredFact): number {
  if (a.at !== b.at) return a.at < b.at ? 1 : -1;
  return b.seq - a.seq;
}

function toFact({ seq: _seq, ...fact }: StoredFact): MemoryFact {
  return fact;
}

/**
 * id 生成方式：时钟时间（base36）+ 本实例计数器，写入前再查一次键是否已存在。
 *
 * 不用 crypto.randomUUID 的理由：引擎要跑在浏览器、Node 和手机内嵌 JS 引擎里，
 * 而 randomUUID 在浏览器里只在安全上下文（https/localhost）可用，
 * React Native 的 Hermes 默认没有 crypto 全局对象；Math.random 也不保证唯一。
 * 时间来自注入的 Clock，计数器保证同一实例同一毫秒内不重复，
 * 存在性检查兜住多个实例（如多个标签页）恰好撞号的情况——本机单用户场景足够。
 */
function createIdGenerator(store: KeyValueStore, clock: Clock) {
  let counter = 0;
  return async (): Promise<string> => {
    const millis = Date.parse(clock.now());
    const stamp = Number.isFinite(millis) ? millis.toString(36) : "0";
    for (;;) {
      counter += 1;
      const id = `f${stamp}-${counter.toString(36)}`;
      if ((await store.get(factKey(id))) === undefined) return id;
    }
  };
}

export function createProfileStore(deps: { store: KeyValueStore; clock: Clock }): ProfileStore {
  const { store, clock } = deps;
  const nextId = createIdGenerator(store, clock);

  /** 读出某个对象的全部事实（未排序）。 */
  async function readFacts(contactId: string): Promise<StoredFact[]> {
    const keys = await store.keys(FACT_PREFIX);
    const records = await Promise.all(keys.map((key) => store.get<StoredFact>(key)));
    return records.filter((fact): fact is StoredFact => fact !== undefined && fact.contactId === contactId);
  }

  return {
    async getContact(id) {
      return store.get<ContactProfile>(contactKey(id));
    },

    async listContacts() {
      const keys = await store.keys(CONTACT_PREFIX);
      const contacts = await Promise.all(keys.map((key) => store.get<ContactProfile>(key)));
      return contacts
        .filter((contact): contact is ContactProfile => contact !== undefined)
        .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    },

    async saveContact(profile) {
      if (!profile.id.trim()) throw new Error("对象档案缺少 id");
      await store.set(contactKey(profile.id), profile);
    },

    async deleteContact(id) {
      const facts = await readFacts(id);
      // 先删事实再删档案：中途失败时最多留下一份空档案，不会留下无主事实。
      await Promise.all(facts.map((fact) => store.delete(factKey(fact.id))));
      await store.delete(contactKey(id));
    },

    async listFacts(contactId, limit) {
      const facts = (await readFacts(contactId)).sort(newestFirst);
      const sliced = limit === undefined ? facts : facts.slice(0, Math.max(0, limit));
      return sliced.map(toFact);
    },

    async addFact(fact) {
      const text = fact.text.trim();
      if (!fact.contactId.trim()) throw new Error("记忆事实缺少 contactId");
      if (!text) throw new Error("记忆事实不能为空");

      const existing = await readFacts(fact.contactId);
      const seq = existing.reduce((max, item) => Math.max(max, item.seq), 0) + 1;
      const saved: StoredFact = { ...fact, text, id: await nextId(), seq };
      await store.set(factKey(saved.id), saved);

      // 上限淘汰：按“新的在前”排好，删掉第 200 条以后的。
      const all = [...existing, saved].sort(newestFirst);
      const overflow = all.slice(MAX_FACTS_PER_CONTACT);
      await Promise.all(overflow.map((item) => store.delete(factKey(item.id))));

      return toFact(saved);
    },

    async deleteFact(id) {
      await store.delete(factKey(id));
    },
  };
}
