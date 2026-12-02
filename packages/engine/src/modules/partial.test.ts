/** 三个模块的“生成中半成品”：映射规则，以及流式回调的接线。 */
import { describe, expect, test } from "bun:test";
import type { AnalysisContext, Judgement, PartialJudgement } from "../contracts/modules.ts";
import type { ModelGateway, ModelRequest } from "../contracts/ports.ts";
import { FakeKnowledge, transcript } from "../testing/index.ts";
import { toPartialReply } from "./advisor.ts";
import { createDrafter, toPartialCandidates } from "./drafter.ts";
import { createJudge, toPartialJudgement } from "./judge.ts";

const skill = { version: "test", core: "## 核心原则\n站在用户一边。", knowledge: new FakeKnowledge([]) };

function context(): AnalysisContext {
  return { transcript: transcript([["other", "周六有空吗"]]), facts: [], goal: "reply", style: "steady" };
}

/** 把完整 JSON 按片段喂给 onText，再返回完整结果的网关。 */
function streamingGateway(json: unknown, pieceSize = 6): { gateway: ModelGateway; requests: ModelRequest[] } {
  const requests: ModelRequest[] = [];
  const text = JSON.stringify(json);
  return {
    requests,
    gateway: {
      async complete(request) {
        requests.push(request);
        for (let i = pieceSize; i < text.length + pieceSize; i += pieceSize) request.onText?.(text.slice(0, i));
        return { text, json, model: "fake" };
      },
    },
  };
}

const judgementJson = {
  intent: "可能想约你",
  intentConfidence: 0.5,
  risk: "low",
  facts: [{ statement: "对方问周六有没有空", quote: "周六有空吗" }],
  hypotheses: ["想见面"],
  unknowns: [],
  action: "acknowledge",
  recommendation: "直接回答",
  nextStep: "回一句",
  stopCondition: "对方拒绝就停",
};

describe("判断半成品", () => {
  test("只取成形的字段；枚举半截不要；事实只有陈述", () => {
    expect(toPartialJudgement({ intent: "可能", risk: "lo" })).toEqual({ intent: "可能" });
    expect(toPartialJudgement({ intent: "可能", risk: "low", facts: [{ statement: "问了周六" }, { quote: "x" }] })).toEqual({
      intent: "可能",
      risk: "low",
      facts: ["问了周六"],
    });
    expect(toPartialJudgement({})).toBeUndefined();
    expect(toPartialJudgement([1])).toBeUndefined();
  });

  test("给了 onPartial 才带 onText；半成品逐步变完整，最终结果仍按原规则校验", async () => {
    const plain = streamingGateway(judgementJson);
    await createJudge({ gateway: plain.gateway, skill }).judge(context());
    expect(plain.requests[0]!.onText).toBeUndefined();

    const streamed = streamingGateway(judgementJson);
    const seen: PartialJudgement[] = [];
    const final: Judgement = await createJudge({ gateway: streamed.gateway, skill }).judge(context(), { onPartial: (p) => seen.push(p) });
    expect(seen.length).toBeGreaterThan(3);
    expect(seen[0]!.intent?.length).toBeLessThanOrEqual("可能想约你".length);
    expect(seen.at(-1)).toMatchObject({ intent: "可能想约你", action: "acknowledge", stopCondition: "对方拒绝就停" });
    // 只有一条对方消息：最终把握度按规则强制为 null，半成品不影响定稿。
    expect(final.intentConfidence).toBeNull();
  });
});

describe("候选半成品", () => {
  test("最多三条，没有 text 的项不要", () => {
    const list = [1, 2, 3, 4].map((n) => ({ text: `第${n}条` }));
    expect(toPartialCandidates({ candidates: list })).toHaveLength(3);
    expect(toPartialCandidates({ candidates: [{ reason: "还没写" }] })).toBeUndefined();
    expect(toPartialCandidates({})).toBeUndefined();
  });

  test("起草时把半成品交给 onPartial", async () => {
    const json = { candidates: [{ text: "有空，怎么了？", reason: "直接", tradeoff: "略平" }] };
    const { gateway } = streamingGateway(json, 4);
    const seen: unknown[] = [];
    const judgement = { ...toPartialJudgement(judgementJson), facts: [], hypotheses: [], unknowns: [], intentConfidence: null } as Judgement;
    const drafts = await createDrafter({ gateway, skill }).draft(context(), judgement, { onPartial: (p) => seen.push(p) });
    expect(seen.at(-1)).toEqual(json.candidates);
    expect(drafts).toEqual(json.candidates);
  });
});

describe("军师回答半成品", () => {
  const json = {
    support: "别急",
    facts: ["她问了周六"],
    scriptsRequested: true,
    scripts: [{ text: "周六下午行", reason: "具体" }],
  };

  test("话术跟随最终结果的取舍：明确不要时不显示，没表态时看模型的 scriptsRequested", () => {
    expect(toPartialReply(json, false)).toEqual({ support: "别急", facts: ["她问了周六"] });
    expect(toPartialReply(json, undefined)?.scripts).toEqual([{ text: "周六下午行", reason: "具体" }]);
    expect(toPartialReply({ ...json, scriptsRequested: false }, undefined)?.scripts).toBeUndefined();
    expect(toPartialReply({ ...json, scriptsRequested: false }, true)?.scripts).toHaveLength(1);
    expect(toPartialReply({}, true)).toBeUndefined();
  });
});
