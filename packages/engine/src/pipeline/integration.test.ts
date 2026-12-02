/**
 * 集成测试：用全部真实模块装配两条流水线，只把模型网关换成按用途回放的替身。
 * 目的是确认各模块按契约拼得起来，而不是验证提示词效果（那是评测 T13 的事）。
 */
import { describe, expect, test } from "bun:test";
import type { ModelPurpose, ModelRequest, ModelResponse, ModelGateway } from "../contracts/ports.ts";
import { createAdvisor } from "../modules/advisor.ts";
import { createChecker } from "../modules/checker.ts";
import { createDrafter } from "../modules/drafter.ts";
import { createJudge } from "../modules/judge.ts";
import { createKnowledgeRouter } from "../modules/knowledge-router.ts";
import { createMemoryExtractor } from "../modules/memory-extractor.ts";
import { createProfileStore } from "../modules/profile-store.ts";
import { createSafetyGate } from "../modules/safety-gate.ts";
import { loadSkillBundle } from "../modules/skill-bundle.ts";
import { FixedClock, MemoryKeyValueStore, transcript } from "../testing/index.ts";
import { runFastPath } from "./fast.ts";
import { runSlowPath } from "./slow.ts";

/** 按用途返回固定 JSON 的网关，并记录调用顺序。 */
class ScriptedGateway implements ModelGateway {
  readonly calls: ModelPurpose[] = [];
  constructor(private readonly replies: Partial<Record<ModelPurpose, unknown>>) {}
  async complete(request: ModelRequest): Promise<ModelResponse> {
    this.calls.push(request.purpose);
    const json = this.replies[request.purpose];
    if (json === undefined) throw new Error(`没有为 ${request.purpose} 准备应答`);
    return { text: JSON.stringify(json), json, model: "scripted" };
  }
}

const skill = loadSkillBundle({
  version: "test",
  core: "## 核心原则\n先接住情绪，再分清事实。\n\n## 安全边界\n不协助操控。",
  docs: [
    { id: "knowledge/06", title: "吸引、约会与关系启动", summary: "想约对方、推进关系时读。", body: "邀约要具体。" },
    { id: "knowledge/17", title: "中国法律、安全与危机转介", summary: "危机时必读。", body: "先确认安全。" },
  ],
});

const replies = {
  judge: {
    intent: "可能是在确认你周六是否有空",
    intentConfidence: 0.6,
    risk: "low",
    facts: [{ statement: "对方问周六有没有空", quote: "周六有空吗" }],
    hypotheses: [],
    unknowns: ["对方想做什么"],
    action: "acknowledge",
    recommendation: "直接回答并顺势问一句",
    nextStep: "回复后看对方是否给出具体安排",
    stopCondition: "对方明确说算了就不追问",
  },
  draft: {
    candidates: [
      { text: "有空呀，怎么啦？", reason: "直接回应", tradeoff: "把主动权交给对方" },
      { text: "周六下午有空，你想去哪？", reason: "顺势推进", tradeoff: "稍显主动" },
    ],
  },
  check: {
    results: [
      { index: 0, blocked: "none", goal: 4, expression: 4 },
      { index: 1, blocked: "none", goal: 5, expression: 4 },
    ],
  },
  route: { ids: ["knowledge/06"] },
  advise: {
    support: "被问有没有空时有点紧张很正常。",
    facts: ["对方主动问了周六"],
    hypotheses: ["对方可能想约你"],
    unknowns: ["具体安排"],
    advice: "先确认对方的想法，再给一个具体时间。",
    action: "今晚回复，看对方是否提出安排。",
    scriptsRequested: false,
    scripts: [],
    memoryUsed: [],
  },
  memory: { facts: [{ text: "对方周末通常有空" }] },
} satisfies Partial<Record<ModelPurpose, unknown>>;

function assemble() {
  const gateway = new ScriptedGateway(replies);
  const clock = new FixedClock();
  const profiles = createProfileStore({ store: new MemoryKeyValueStore(), clock });
  const gate = createSafetyGate();
  const router = createKnowledgeRouter({ knowledge: skill.knowledge, gateway });
  return {
    gateway,
    profiles,
    fast: {
      gate,
      profiles,
      judge: createJudge({ gateway, skill }),
      drafter: createDrafter({ gateway, skill }),
      checker: createChecker({ gateway }),
    },
    slow: {
      gate,
      profiles,
      advisor: createAdvisor({ gateway, skill, router }),
      memory: createMemoryExtractor({ gateway, clock }),
    },
  };
}

describe("真实模块装配", () => {
  test("快路：判断 → 起草 → 检查，候选按分数排序", async () => {
    const app = assemble();
    const result = await runFastPath(app.fast, { transcript: transcript([["other", "周六有空吗"]]) });
    expect(app.gateway.calls).toEqual(["judge", "draft", "check"]);
    if (result.status !== "ok") throw new Error(`期望 ok，得到 ${result.status}`);
    expect(result.judgement.facts).toEqual([{ text: "对方问周六有没有空", quote: "周六有空吗" }]);
    expect(result.check).toBe("checked");
    // 对方消息只有一条，判断必须把把握度置空。
    expect(result.judgement.intentConfidence).toBeNull();
    expect(result.candidates.map((c) => [c.text, c.score])).toEqual([
      ["周六下午有空，你想去哪？", 4.7],
      ["有空呀，怎么啦？", 4],
    ]);
  });

  test("快路：对方要求停止联系时，安全闸拦下且不调用模型", async () => {
    const app = assemble();
    const result = await runFastPath(app.fast, {
      transcript: transcript([
        ["me", "在吗"],
        ["other", "以后不要再联系我了"],
        ["me", "为什么"],
      ]),
    });
    expect(result.status).toBe("halted");
    expect(app.gateway.calls).toEqual([]);
  });

  test("慢路：危机表达被拦下且不调用模型", async () => {
    const app = assemble();
    const result = await runSlowPath(app.slow, { history: [], message: "我真的不想活了" });
    expect(result).toMatchObject({ status: "halted", verdict: { kind: "crisis" } });
    expect(app.gateway.calls).toEqual([]);
  });

  test("慢路：路由 → 军师 → 记忆提议，记忆不自动写入", async () => {
    const app = assemble();
    await app.profiles.saveContact({ id: "a", name: "小A", relationship: "暧昧对象" });
    const result = await runSlowPath(app.slow, {
      history: [],
      message: "她问我周六有没有空，我该怎么想？",
      material: { transcript: transcript([["other", "周六有空吗"]], { contactId: "a" }) },
    });
    expect(app.gateway.calls).toEqual(["route", "advise", "memory"]);
    if (result.status !== "ok") throw new Error(`期望 ok，得到 ${result.status}`);
    expect(result.reply.sources).toEqual(["knowledge/06"]);
    expect(result.proposedFacts).toMatchObject([{ contactId: "a", text: "对方周末通常有空", origin: "extracted" }]);
    expect(await app.profiles.listFacts("a")).toEqual([]);
  });
});
