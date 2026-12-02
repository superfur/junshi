import { describe, expect, test } from "bun:test";
import { ModelError } from "../contracts/ports.ts";
import { FakeGateway, FakeKnowledge, transcript } from "../testing/index.ts";
import {
  createKnowledgeRouter,
  isSafetyQuery,
  keywordRoute,
  MAX_ROUTED_DOCS,
  SAFETY_DOC_ID,
} from "./knowledge-router.ts";
import { loadSkillBundle } from "./skill-bundle.ts";

const docs = [
  { id: "knowledge/07", title: "沟通、冲突与修复", summary: "吵架了、冷战、想道歉时读。", body: "冲突正文" },
  { id: "knowledge/09", title: "在线约会与数字关系", summary: "网聊、已读不回、回消息慢时读。", body: "网聊正文" },
  { id: "knowledge/15", title: "分手、背叛与关系修复", summary: "想分手、想复合、发现出轨时读。", body: "分手正文" },
  { id: "knowledge/17", title: "中国法律、安全与危机转介", summary: "家暴、跟踪、威胁、自伤时必读。", body: "安全正文" },
  { id: "practical/高情商拒绝", title: "高情商拒绝", summary: "想拒绝邀约或请求又不想伤人时读。", body: "拒绝正文" },
];
const knowledge = new FakeKnowledge(docs);

describe("技能包加载", () => {
  const bundle = loadSkillBundle({ version: "0.1.0", core: "行为内核", docs });

  test("目录不含正文，正文按 id 读取", async () => {
    const catalog = await bundle.knowledge.catalog();
    expect(catalog).toHaveLength(docs.length);
    expect(catalog[0]).toEqual({ id: "knowledge/07", title: "沟通、冲突与修复", summary: "吵架了、冷战、想道歉时读。" });
    expect(await bundle.knowledge.read("knowledge/09")).toBe("网聊正文");
    expect(bundle.version).toBe("0.1.0");
    expect(bundle.core).toBe("行为内核");
  });

  test("读取不存在的 id 抛错", async () => {
    await expect(bundle.knowledge.read("knowledge/99")).rejects.toThrow("knowledge/99");
  });

  test("重复 id 在加载时就报错", () => {
    expect(() => loadSkillBundle({ version: "1", core: "", docs: [docs[0]!, docs[0]!] })).toThrow("重复");
  });
});

describe("关键词回退", () => {
  test("按重合程度挑出相关文档", async () => {
    expect(keywordRoute("我们吵架后一直冷战，我想道歉", await knowledge.catalog())).toEqual(["knowledge/07"]);
  });

  test("毫不相关的问题返回空", async () => {
    expect(keywordRoute("abc xyz", await knowledge.catalog())).toEqual([]);
  });

  test("最多返回两篇", async () => {
    const ids = keywordRoute("吵架冷战想分手想复合又已读不回还想拒绝邀约", await knowledge.catalog());
    expect(ids.length).toBeLessThanOrEqual(2);
  });
});

describe("安全问题识别", () => {
  test.each(["他昨天又动手打我了", "前任一直跟踪我", "她威胁要把聊天记录散布出去", "我不想活了", "这样算违法吗，能报警吗"])(
    "命中：%s",
    (text) => expect(isSafetyQuery(text)).toBe(true),
  );
  test.each(["她回消息好慢", "周六想约她吃饭", "笑死我了", "他说最近工作累死了", "怎么拒绝同事的邀请"])(
    "不命中：%s",
    (text) => expect(isSafetyQuery(text)).toBe(false),
  );
});

describe("知识路由", () => {
  test("用模型路由，并把目录发给模型", async () => {
    const gateway = new FakeGateway([{ json: { ids: ["knowledge/09"] } }]);
    const router = createKnowledgeRouter({ knowledge, gateway });
    expect(await router.route("她已读不回怎么办")).toEqual(["knowledge/09"]);
    const request = gateway.requests[0]!;
    expect(request.purpose).toBe("route");
    expect(request.jsonSchema).toBeDefined();
    expect(request.system).toContain("knowledge/15｜分手、背叛与关系修复");
  });

  test("模型编造的 id 和重复 id 被丢弃", async () => {
    const gateway = new FakeGateway([{ json: { ids: ["knowledge/99", "knowledge/07", "knowledge/07", 42] } }]);
    const router = createKnowledgeRouter({ knowledge, gateway });
    expect(await router.route("吵架了")).toEqual(["knowledge/07"]);
  });

  test("最多三篇", async () => {
    const gateway = new FakeGateway([{ json: { ids: docs.map((doc) => doc.id) } }]);
    const ids = await createKnowledgeRouter({ knowledge, gateway }).route("随便问问");
    expect(ids).toHaveLength(MAX_ROUTED_DOCS);
  });

  test("模型返回空数组时尊重它，不再回退", async () => {
    const gateway = new FakeGateway([{ json: { ids: [] } }]);
    expect(await createKnowledgeRouter({ knowledge, gateway }).route("吵架了想道歉")).toEqual([]);
  });

  test("模型报错时回退到关键词路由", async () => {
    const gateway = new FakeGateway([new ModelError("network", "断网", true)]);
    const router = createKnowledgeRouter({ knowledge, gateway });
    expect(await router.route("吵架后冷战，想道歉")).toEqual(["knowledge/07"]);
  });

  test("模型输出形状不对时回退", async () => {
    const gateway = new FakeGateway([{ json: { result: "knowledge/07" } }]);
    expect(await createKnowledgeRouter({ knowledge, gateway }).route("吵架后冷战，想道歉")).toEqual(["knowledge/07"]);
  });

  test("没有模型网关时直接用关键词路由", async () => {
    expect(await createKnowledgeRouter({ knowledge }).route("想分手又想复合")).toEqual(["knowledge/15"]);
  });

  test("安全问题一定带上安全文档，且排在最前", async () => {
    const gateway = new FakeGateway([{ json: { ids: ["knowledge/15", "knowledge/07", "knowledge/09"] } }]);
    const ids = await createKnowledgeRouter({ knowledge, gateway }).route("他动手打我，我想分手");
    expect(ids[0]).toBe(SAFETY_DOC_ID);
    expect(ids).toHaveLength(MAX_ROUTED_DOCS);
  });

  test("关键词回退时安全问题同样带上安全文档", async () => {
    expect(await createKnowledgeRouter({ knowledge }).route("前任一直跟踪我")).toContain(SAFETY_DOC_ID);
  });

  test("对话里出现安全信号也会触发，即使问题本身没提", async () => {
    const context = {
      transcript: transcript([["other", "你再不回我就去你公司蹲守"]]),
      facts: [],
      goal: "reply" as const,
      style: "steady",
    };
    const ids = await createKnowledgeRouter({ knowledge }).route("这句怎么回", context);
    expect(ids).toContain(SAFETY_DOC_ID);
  });

  test("带上下文时把最近的对话和目标一并交给模型", async () => {
    const gateway = new FakeGateway([{ json: { ids: [] } }]);
    const context = {
      transcript: transcript([["other", "周六有空吗"]]),
      facts: [],
      goal: "advance" as const,
      style: "steady",
    };
    await createKnowledgeRouter({ knowledge, gateway }).route("怎么回", context);
    const text = gateway.requests[0]!.turns[0]!.text;
    expect(text).toContain("对方：周六有空吗");
    expect(text).toContain("advance");
  });
});
