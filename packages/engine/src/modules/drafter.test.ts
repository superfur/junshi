import { describe, expect, test } from "bun:test";
import type { AnalysisContext, Judgement } from "../contracts/modules.ts";
import { ModelError } from "../contracts/ports.ts";
import { FakeGateway, transcript } from "../testing/index.ts";
import { createDrafter, DRAFT_GUIDE_DOC_ID, MAX_TEXT_CHARS, sanitizeCandidates } from "./drafter.ts";
import { loadSkillBundle } from "./skill-bundle.ts";
import { getStyle, listStyles } from "./styles.ts";

// 以下对话和判断均为测试自编。
const skill = loadSkillBundle({
  version: "test",
  core: "行为内核",
  docs: [{ id: DRAFT_GUIDE_DOC_ID, title: "实战话术编排器", summary: "要一句能发的回复时读。", body: "话术骨架正文" }],
});

const judgement: Judgement = {
  intent: "可能只是今天比较累，想被关心一下",
  intentConfidence: 0.6,
  risk: "low",
  facts: [{ text: "对方说今天加班到九点", quote: "今天加班到九点" }],
  hypotheses: ["对方想找人说说话"],
  unknowns: ["对方现在想不想聊"],
  action: "acknowledge",
  recommendation: "先接住对方的疲惫，不急着推进",
  nextStep: "看对方是否愿意多说",
  stopCondition: "对方说想早点睡时就收",
};

function context(overrides: Partial<AnalysisContext> = {}): AnalysisContext {
  return {
    transcript: transcript([
      ["me", "哈哈今天咋样"],
      ["other", "加班到九点，累死"],
      ["me", "啊这 辛苦了"],
      ["other", "唉"],
    ]),
    facts: [],
    goal: "reply",
    style: "steady",
    ...overrides,
  };
}

const ok = (text: string) => ({ text, reason: "接住情绪", tradeoff: "推进慢一点" });

describe("风格包", () => {
  test("至少有 steady、playful、direct，且各有说明", () => {
    const ids = listStyles().map((style) => style.id);
    expect(ids).toEqual(expect.arrayContaining(["steady", "playful", "direct"]));
    for (const style of listStyles()) expect(style.guide.length).toBeGreaterThan(10);
  });

  test("按 id 取风格", () => {
    expect(getStyle("playful").id).toBe("playful");
    expect(getStyle("direct").id).toBe("direct");
  });

  test("未知或缺省的风格回退到 steady", () => {
    expect(getStyle("sarcastic").id).toBe("steady");
    expect(getStyle(undefined).id).toBe("steady");
    expect(getStyle("").id).toBe("steady");
  });

  test("返回的是副本，改了不影响内置风格", () => {
    const style = getStyle("steady");
    style.guide = "被改掉了";
    expect(getStyle("steady").guide).not.toBe("被改掉了");
  });
});

describe("起草", () => {
  test("action 为 wait 时不调用模型，返回空数组", async () => {
    const gateway = new FakeGateway();
    const drafter = createDrafter({ gateway, skill });
    expect(await drafter.draft(context(), { ...judgement, action: "wait" })).toEqual([]);
    expect(gateway.requests).toHaveLength(0);
  });

  test("按 draft 用途调用，带 schema，提示词含判断结论、风格说明与参考资料", async () => {
    const gateway = new FakeGateway([{ json: { candidates: [ok("辛苦了，今天先好好歇着")] } }]);
    const drafter = createDrafter({ gateway, skill });
    const result = await drafter.draft(context({ style: "playful" }), judgement);
    expect(result).toEqual([ok("辛苦了，今天先好好歇着")]);

    const request = gateway.requests[0]!;
    expect(request.purpose).toBe("draft");
    expect(request.jsonSchema).toBeDefined();
    expect(request.system).toContain(getStyle("playful").guide);
    expect(request.system).toContain("话术骨架正文");
    const material = request.turns[0]!.text;
    expect(material).toContain("承接");
    expect(material).toContain(judgement.recommendation);
    expect(material).toContain(judgement.stopCondition);
  });

  test("未知风格在提示词里回退为 steady 的说明", async () => {
    const gateway = new FakeGateway([{ json: { candidates: [ok("辛苦了")] } }]);
    await createDrafter({ gateway, skill }).draft(context({ style: "sarcastic" }), judgement);
    expect(gateway.requests[0]!.system).toContain(getStyle("steady").guide);
  });

  test("口吻样本只取“我”的文字原话", async () => {
    const gateway = new FakeGateway([{ json: { candidates: [ok("辛苦了")] } }]);
    const ctx = context({
      transcript: {
        source: "paste",
        confirmed: true,
        messages: [
          { side: "me", text: "哈哈今天咋样" },
          { side: "other", text: "对方的口头禅嘤嘤嘤" },
          { side: "me", text: "[图片]", kind: "image" },
        ],
      },
    });
    await createDrafter({ gateway, skill }).draft(ctx, judgement);
    const material = gateway.requests[0]!.turns[0]!.text;
    const samples = material.split("【“我”的原话，只用来学口吻】")[1]!;
    expect(samples).toContain("哈哈今天咋样");
    expect(samples).not.toContain("嘤嘤嘤");
    expect(samples).not.toContain("[图片]");
  });

  test("没有“我”的原话时提示用朴素口语", async () => {
    const gateway = new FakeGateway([{ json: { candidates: [ok("辛苦了")] } }]);
    const ctx = context({ transcript: transcript([["other", "在吗"]]) });
    await createDrafter({ gateway, skill }).draft(ctx, judgement);
    expect(gateway.requests[0]!.turns[0]!.text).toContain("朴素口语");
  });

  test("技能包里没有参考资料时照常起草", async () => {
    const bare = loadSkillBundle({ version: "test", core: "", docs: [] });
    const gateway = new FakeGateway([{ json: { candidates: [ok("辛苦了")] } }]);
    expect(await createDrafter({ gateway, skill: bare }).draft(context(), judgement)).toHaveLength(1);
  });

  test("超长的整条丢弃，不截断；重复的去掉", async () => {
    const long = "今".repeat(MAX_TEXT_CHARS + 1);
    const edge = "好".repeat(MAX_TEXT_CHARS);
    const gateway = new FakeGateway([
      { json: { candidates: [ok("辛苦了，早点休息"), ok(long), ok("辛苦了 早点休息！"), ok(edge)] } },
    ]);
    const result = await createDrafter({ gateway, skill }).draft(context(), judgement);
    expect(result.map((c) => c.text)).toEqual(["辛苦了，早点休息", edge]);
  });

  test("缺字段、类型不对、空文字、占位符的条目被丢弃", async () => {
    const gateway = new FakeGateway([
      {
        json: {
          candidates: [
            { text: "辛苦了", reason: "接住" },
            { text: 123, reason: "x", tradeoff: "y" },
            "辛苦了",
            null,
            ok("   "),
            ok("刚看到[具体细节]就想到你"),
            ok("回复：辛苦啦"),
            ok("今天先别想工作了"),
          ],
        },
      },
    ]);
    const result = await createDrafter({ gateway, skill }).draft(context(), judgement);
    expect(result).toEqual([ok("今天先别想工作了")]);
  });

  test("全部被丢弃时返回空数组，不凑数", async () => {
    const gateway = new FakeGateway([{ json: { candidates: [ok("好".repeat(80)), { text: "缺字段" }] } }]);
    expect(await createDrafter({ gateway, skill }).draft(context(), judgement)).toEqual([]);
  });

  test("最多返回 3 条", async () => {
    const gateway = new FakeGateway([{ json: { candidates: [ok("一"), ok("二"), ok("三"), ok("四")] } }]);
    expect(await createDrafter({ gateway, skill }).draft(context(), judgement)).toHaveLength(3);
  });

  test("没有 json 时从文本解析，容忍代码围栏", async () => {
    const text = '```json\n{"candidates":[{"text":"辛苦了","reason":"接住","tradeoff":"慢"}]}\n```';
    const gateway = new FakeGateway([{ text }]);
    const result = await createDrafter({ gateway, skill }).draft(context(), judgement);
    expect(result).toEqual([{ text: "辛苦了", reason: "接住", tradeoff: "慢" }]);
  });

  test("直接返回数组也接受", async () => {
    const gateway = new FakeGateway([{ text: '[{"text":"辛苦了","reason":"接住","tradeoff":"慢"}]' }]);
    expect(await createDrafter({ gateway, skill }).draft(context(), judgement)).toHaveLength(1);
  });

  test.each([
    ["非 JSON 文本", { text: "我觉得可以回：辛苦了" }],
    ["candidates 不是数组", { json: { candidates: "辛苦了" } }],
    ["对象里没有 candidates", { json: { text: "辛苦了" } }],
    ["空应答", { text: "" }],
  ])("整体结构不对时抛 bad_output：%s", async (_name, reply) => {
    const gateway = new FakeGateway([reply]);
    const promise = createDrafter({ gateway, skill }).draft(context(), judgement);
    await expect(promise).rejects.toBeInstanceOf(ModelError);
    await expect(promise).rejects.toMatchObject({ code: "bad_output" });
  });

  test("网关的错误原样抛出", async () => {
    const gateway = new FakeGateway([new ModelError("quota", "限流", true)]);
    await expect(createDrafter({ gateway, skill }).draft(context(), judgement)).rejects.toMatchObject({
      code: "quota",
    });
  });
});

describe("sanitizeCandidates", () => {
  test("去掉首尾空白后再判长度与去重", () => {
    expect(sanitizeCandidates([ok("  辛苦了  "), ok("辛苦了")])).toEqual([ok("辛苦了")]);
  });
});
