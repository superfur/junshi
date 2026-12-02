import { describe, expect, test } from "bun:test";
import { FixedClock, MemoryKeyValueStore } from "../testing/index.ts";
import { createProfileStore, MAX_FACTS_PER_CONTACT } from "./profile-store.ts";

function setup() {
  const store = new MemoryKeyValueStore();
  const clock = new FixedClock("2026-03-01T08:00:00.000Z");
  return { store, clock, profiles: createProfileStore({ store, clock }) };
}

const xiaoA = { id: "a", name: "小A", relationship: "同事" };
const xiaoB = { id: "b", name: "小B", relationship: "暧昧对象", goal: "约出来见一面" };

describe("对象档案", () => {
  test("保存、读取、覆盖、列出、删除", async () => {
    const { store, profiles } = setup();
    await profiles.saveContact(xiaoB);
    await profiles.saveContact(xiaoA);
    expect(store.data.has("contact:a")).toBe(true);
    expect(await profiles.getContact("b")).toEqual(xiaoB);
    expect(await profiles.getContact("不存在")).toBeUndefined();

    await profiles.saveContact({ ...xiaoA, stage: "刚认识" });
    expect((await profiles.getContact("a"))?.stage).toBe("刚认识");
    expect((await profiles.listContacts()).map((c) => c.id)).toEqual(["a", "b"]);

    await profiles.deleteContact("a");
    expect(await profiles.getContact("a")).toBeUndefined();
    expect((await profiles.listContacts()).map((c) => c.id)).toEqual(["b"]);
  });

  test("空 id 拒绝保存", async () => {
    const { profiles } = setup();
    await expect(profiles.saveContact({ id: " ", name: "无名" })).rejects.toThrow();
  });
});

describe("记忆事实", () => {
  test("addFact 生成唯一 id、写到 fact: 键下并去掉首尾空白", async () => {
    const { store, profiles } = setup();
    const first = await profiles.addFact({ contactId: "a", text: " 她周三固定加班 ", origin: "user_stated", at: "2026-03-01T08:00:00.000Z" });
    const second = await profiles.addFact({ contactId: "a", text: "她不喝咖啡", origin: "extracted", at: "2026-03-01T08:00:00.000Z" });
    expect(first.id).not.toBe(second.id);
    expect(first.text).toBe("她周三固定加班");
    expect(store.data.has(`fact:${first.id}`)).toBe(true);
    // 对外返回的对象只有契约字段
    expect(Object.keys(first).sort()).toEqual(["at", "contactId", "id", "origin", "text"]);
    expect((await profiles.listFacts("a"))[1]).toEqual(first);
  });

  test("空文字或缺 contactId 拒绝写入", async () => {
    const { profiles } = setup();
    await expect(profiles.addFact({ contactId: "a", text: "  ", origin: "user_stated", at: "2026-03-01T00:00:00.000Z" })).rejects.toThrow();
    await expect(profiles.addFact({ contactId: "", text: "x", origin: "user_stated", at: "2026-03-01T00:00:00.000Z" })).rejects.toThrow();
  });

  test("两个实例共用同一存储、同一时刻写入也不撞号", async () => {
    const store = new MemoryKeyValueStore();
    const clock = new FixedClock();
    const one = createProfileStore({ store, clock });
    const two = createProfileStore({ store, clock });
    const ids = new Set<string>();
    for (let i = 0; i < 5; i++) {
      ids.add((await one.addFact({ contactId: "a", text: `一${i}`, origin: "user_stated", at: clock.now() })).id);
      ids.add((await two.addFact({ contactId: "a", text: `二${i}`, origin: "user_stated", at: clock.now() })).id);
    }
    expect(ids.size).toBe(10);
    expect(await one.listFacts("a")).toHaveLength(10);
  });

  test("listFacts 新的在前；时间相同按写入先后；limit 生效；只返回该对象的", async () => {
    const { profiles } = setup();
    await profiles.addFact({ contactId: "a", text: "旧", origin: "user_stated", at: "2026-01-01T00:00:00.000Z" });
    await profiles.addFact({ contactId: "a", text: "最新", origin: "user_stated", at: "2026-03-01T00:00:00.000Z" });
    await profiles.addFact({ contactId: "a", text: "中间", origin: "user_stated", at: "2026-02-01T00:00:00.000Z" });
    await profiles.addFact({ contactId: "a", text: "最新·后写", origin: "user_stated", at: "2026-03-01T00:00:00.000Z" });
    await profiles.addFact({ contactId: "b", text: "别人的", origin: "user_stated", at: "2026-04-01T00:00:00.000Z" });

    expect((await profiles.listFacts("a")).map((f) => f.text)).toEqual(["最新·后写", "最新", "中间", "旧"]);
    expect((await profiles.listFacts("a", 2)).map((f) => f.text)).toEqual(["最新·后写", "最新"]);
    expect(await profiles.listFacts("a", 0)).toEqual([]);
    expect(await profiles.listFacts("没有")).toEqual([]);
  });

  test("deleteFact 只删一条；删不存在的不报错", async () => {
    const { profiles } = setup();
    const keep = await profiles.addFact({ contactId: "a", text: "留", origin: "user_stated", at: "2026-01-01T00:00:00.000Z" });
    const drop = await profiles.addFact({ contactId: "a", text: "删", origin: "user_stated", at: "2026-01-02T00:00:00.000Z" });
    await profiles.deleteFact(drop.id);
    await profiles.deleteFact("不存在");
    expect(await profiles.listFacts("a")).toEqual([keep]);
  });

  test("删除对象时级联删除其全部事实，不动别人的", async () => {
    const { store, profiles } = setup();
    await profiles.saveContact(xiaoA);
    await profiles.saveContact(xiaoB);
    for (let i = 0; i < 3; i++) {
      await profiles.addFact({ contactId: "a", text: `A的事实${i}`, origin: "user_stated", at: "2026-01-01T00:00:00.000Z" });
    }
    const other = await profiles.addFact({ contactId: "b", text: "B的事实", origin: "user_stated", at: "2026-01-01T00:00:00.000Z" });

    await profiles.deleteContact("a");
    expect(await profiles.listFacts("a")).toEqual([]);
    expect(await profiles.listFacts("b")).toEqual([other]);
    expect(await store.keys("fact:")).toEqual([`fact:${other.id}`]);
    expect(await store.keys("contact:")).toEqual(["contact:b"]);
  });

  test(`每个对象最多 ${MAX_FACTS_PER_CONTACT} 条，超出删最旧的，不影响其他对象`, async () => {
    const { store, profiles } = setup();
    await profiles.addFact({ contactId: "b", text: "B的事实", origin: "user_stated", at: "2025-01-01T00:00:00.000Z" });
    const base = Date.parse("2026-01-01T00:00:00.000Z");
    for (let i = 0; i < MAX_FACTS_PER_CONTACT + 5; i++) {
      await profiles.addFact({ contactId: "a", text: `事实${i}`, origin: "extracted", at: new Date(base + i * 60_000).toISOString() });
    }
    const facts = await profiles.listFacts("a");
    expect(facts).toHaveLength(MAX_FACTS_PER_CONTACT);
    expect(facts[0]?.text).toBe(`事实${MAX_FACTS_PER_CONTACT + 4}`);
    expect(facts.at(-1)?.text).toBe("事实5");
    expect(await store.keys("fact:")).toHaveLength(MAX_FACTS_PER_CONTACT + 1);
    expect(await profiles.listFacts("b")).toHaveLength(1);
  });

  test("补录一条比现有都旧的事实时，若已满则淘汰的正是它自己", async () => {
    const { profiles } = setup();
    const base = Date.parse("2026-01-01T00:00:00.000Z");
    for (let i = 0; i < MAX_FACTS_PER_CONTACT; i++) {
      await profiles.addFact({ contactId: "a", text: `事实${i}`, origin: "extracted", at: new Date(base + i * 1000).toISOString() });
    }
    await profiles.addFact({ contactId: "a", text: "很久以前", origin: "user_stated", at: "2020-01-01T00:00:00.000Z" });
    const facts = await profiles.listFacts("a");
    expect(facts).toHaveLength(MAX_FACTS_PER_CONTACT);
    expect(facts.some((f) => f.text === "很久以前")).toBe(false);
  });
});
