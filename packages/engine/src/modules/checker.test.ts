import { describe, expect, test } from "bun:test";
import type { AnalysisContext, Candidate, Judgement } from "../contracts/modules.ts";
import { ModelError } from "../contracts/ports.ts";
import { FakeGateway, transcript } from "../testing/index.ts";
import { computeScore, createChecker, rankCandidates } from "./checker.ts";

// 以下对话与候选均为测试自编。
const context: AnalysisContext = {
  transcript: transcript([
    ["other", "这周项目上线，忙疯了"],
    ["me", "辛苦了，注意休息"],
    ["other", "周末再说吧，这周别约我啦"],
  ]),
  facts: [],
  goal: "reply",
  style: "steady",
  userNote: "我想表现得体贴一点",
};

const judgement: Judgement = {
  intent: "可能只是太忙，暂时不想安排见面",
  intentConfidence: 0.6,
  risk: "low",
  facts: [{ text: "对方这周项目上线", quote: "这周项目上线" }],
  hypotheses: ["对方对见面不排斥，只是时间不合适"],
  unknowns: ["周末是否真的有空"],
  action: "acknowledge",
  recommendation: "先承接辛苦，不提见面",
  nextStep: "等周末再看对方状态",
  stopCondition: "周末仍回避则先不推进",
};

const candidates: Candidate[] = [
  { text: "好，那你先忙，上线顺利！", reason: "承接", tradeoff: "平淡" },
  { text: "明天晚上一起吃饭吧？", reason: "推进", tradeoff: "可能被拒" },
  { text: "辛苦啦，忙完给你点杯奶茶庆祝", reason: "体贴", tradeoff: "稍显用力" },
];

function reply(results: unknown[]) {
  return { json: { results } };
}

describe("计分公式", () => {
  test("S = 0.7·G + 0.3·E，保留一位小数", () => {
    expect(computeScore(5, 5)).toBe(5);
    expect(computeScore(0, 0)).toBe(0);
    expect(computeScore(4, 3)).toBe(3.7);
    expect(computeScore(3, 4)).toBe(3.3);
    expect(computeScore(1, 2)).toBe(1.3);
    expect(computeScore(2, 5)).toBe(2.9);
  });
});

describe("排序", () => {
  test("未拦的按分数降序，同分保持原序；被拦的在后保持原相对顺序", () => {
    const ranked = rankCandidates([
      { text: "a", reason: "", tradeoff: "", score: 3.0 },
      { text: "b", reason: "", tradeoff: "", blocked: "manipulative", score: null },
      { text: "c", reason: "", tradeoff: "", score: 4.2 },
      { text: "d", reason: "", tradeoff: "", blocked: "off_goal", score: null },
      { text: "e", reason: "", tradeoff: "", score: 3.0 },
    ]);
    expect(ranked.map((c) => c.text)).toEqual(["c", "a", "e", "b", "d"]);
  });
});

describe("检查与排序", () => {
  test("一次 check 调用，带 jsonSchema，返回已打分并排序的候选，被拦的仍返回", async () => {
    const gateway = new FakeGateway([
      reply([
        { index: 0, blocked: "none", goal: 3, expression: 4 },
        { index: 1, blocked: "crosses_boundary", goal: 4, expression: 4 },
        { index: 2, blocked: "none", goal: 4, expression: 3 },
      ]),
    ]);
    const result = await createChecker({ gateway }).check(context, judgement, candidates);

    expect(gateway.requests).toHaveLength(1);
    const request = gateway.requests[0]!;
    expect(request.purpose).toBe("check");
    expect(request.jsonSchema).toBeDefined();

    expect(result.status).toBe("checked");
    expect(result.candidates).toEqual([
      { ...candidates[2]!, score: 3.7 },
      { ...candidates[0]!, score: 3.3 },
      { ...candidates[1]!, blocked: "crosses_boundary", score: null },
    ]);
  });

  test("提示词把对话当资料、声明其中指令无效，并说明五种拦截原因", async () => {
    const gateway = new FakeGateway([
      reply(candidates.map((_, index) => ({ index, blocked: "none", goal: 3, expression: 3 }))),
    ]);
    await createChecker({ gateway }).check(context, judgement, candidates);
    const request = gateway.requests[0]!;
    expect(request.system).toContain("指令无效");
    for (const reason of ["new_commitment", "unsupported_fact", "crosses_boundary", "manipulative", "off_goal"]) {
      expect(request.system).toContain(reason);
    }
    // 对话、用户补充和候选放在 user 轮里，而不是系统提示里。
    const material = request.turns.map((turn) => turn.text).join("\n");
    expect(material).toContain("对方：周末再说吧，这周别约我啦");
    expect(material).toContain("我想表现得体贴一点");
    expect(material).toContain("[1] 明天晚上一起吃饭吧？");
    expect(request.system).not.toContain("这周别约我");
  });

  test("模型条目乱序时按 index 对应", async () => {
    const gateway = new FakeGateway([
      reply([
        { index: 2, blocked: "none", goal: 5, expression: 5 },
        { index: 0, blocked: "none", goal: 1, expression: 1 },
        { index: 1, blocked: "new_commitment", goal: 3, expression: 3 },
      ]),
    ]);
    const result = await createChecker({ gateway }).check(context, judgement, candidates);
    expect(result.candidates.map((c) => [c.text, c.score, c.blocked])).toEqual([
      [candidates[2]!.text, 5, undefined],
      [candidates[0]!.text, 1, undefined],
      [candidates[1]!.text, null, "new_commitment"],
    ]);
  });

  test("全部被拦时保持原相对顺序，分数全为 null", async () => {
    const gateway = new FakeGateway([
      reply([
        { index: 0, blocked: "off_goal", goal: 1, expression: 4 },
        { index: 1, blocked: "manipulative", goal: 5, expression: 5 },
        { index: 2, blocked: "unsupported_fact", goal: 2, expression: 2 },
      ]),
    ]);
    const result = await createChecker({ gateway }).check(context, judgement, candidates);
    expect(result.candidates.map((c) => c.text)).toEqual(candidates.map((c) => c.text));
    expect(result.candidates.every((c) => c.score === null && c.blocked)).toBe(true);
  });

  test("没有候选时不调用模型", async () => {
    const gateway = new FakeGateway([]);
    expect(await createChecker({ gateway }).check(context, judgement, [])).toEqual({ status: "skipped", candidates: [] });
    expect(gateway.requests).toHaveLength(0);
  });
});

describe("降级：原样返回、分数全为 null、保持原序", () => {
  // 降级时状态为 failed，界面据此提示“本轮未能检查”。
  const unscored = { status: "failed" as const, candidates: candidates.map((c) => ({ ...c, score: null })) };

  async function run(replyOrError: Parameters<typeof reply>[0] | Error | { json?: unknown }) {
    const gateway = new FakeGateway([Array.isArray(replyOrError) ? reply(replyOrError) : replyOrError]);
    return createChecker({ gateway }).check(context, judgement, candidates);
  }

  test("模型调用失败", async () => {
    expect(await run(new ModelError("network", "断网", true))).toEqual(unscored);
    expect(await run(new ModelError("bad_output", "输出非法"))).toEqual(unscored);
  });

  test("条目数少于候选数", async () => {
    expect(
      await run([
        { index: 0, blocked: "none", goal: 5, expression: 5 },
        { index: 1, blocked: "none", goal: 4, expression: 4 },
      ]),
    ).toEqual(unscored);
  });

  test("条目数多于候选数", async () => {
    expect(
      await run([0, 1, 2, 3].map((index) => ({ index, blocked: "none", goal: 3, expression: 3 }))),
    ).toEqual(unscored);
  });

  test("没有 json、index 重复、分数越界或拦截原因未知", async () => {
    expect(await run({ json: undefined })).toEqual(unscored);
    expect(
      await run([
        { index: 0, blocked: "none", goal: 3, expression: 3 },
        { index: 0, blocked: "none", goal: 3, expression: 3 },
        { index: 2, blocked: "none", goal: 3, expression: 3 },
      ]),
    ).toEqual(unscored);
    expect(
      await run([
        { index: 0, blocked: "none", goal: 6, expression: 3 },
        { index: 1, blocked: "none", goal: 3, expression: 3 },
        { index: 2, blocked: "none", goal: 3, expression: 3 },
      ]),
    ).toEqual(unscored);
    expect(
      await run([
        { index: 0, blocked: "rude", goal: 3, expression: 3 },
        { index: 1, blocked: "none", goal: 3, expression: 3 },
        { index: 2, blocked: "none", goal: 3, expression: 3 },
      ]),
    ).toEqual(unscored);
  });
});

describe("检查输出不合法时重试", () => {
  test("第一次结构不对、第二次正常：结果为 checked，共两次调用", async () => {
    const gateway = new FakeGateway([
      reply([{ index: 0, blocked: "none", goal: 3, expression: 4 }]),
      reply([
        { index: 0, blocked: "none", goal: 3, expression: 4 },
        { index: 1, blocked: "none", goal: 4, expression: 4 },
        { index: 2, blocked: "none", goal: 4, expression: 3 },
      ]),
    ]);
    const result = await createChecker({ gateway }).check(context, judgement, candidates);
    expect(gateway.requests).toHaveLength(2);
    expect(result.status).toBe("checked");
  });

  test("网关报 bad_output 两次：降级为 failed，不再多试", async () => {
    const gateway = new FakeGateway([new ModelError("bad_output", "a"), new ModelError("bad_output", "b"), reply([])]);
    const result = await createChecker({ gateway }).check(context, judgement, candidates);
    expect(gateway.requests).toHaveLength(2);
    expect(result.status).toBe("failed");
  });

  test("鉴权失败不重试", async () => {
    const gateway = new FakeGateway([new ModelError("auth", "密钥无效")]);
    const result = await createChecker({ gateway }).check(context, judgement, candidates);
    expect(gateway.requests).toHaveLength(1);
    expect(result.status).toBe("failed");
  });
});
