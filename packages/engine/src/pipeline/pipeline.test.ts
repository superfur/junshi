import { describe, expect, test } from "bun:test";
import type {
  AdvisorReply,
  Candidate,
  CheckedCandidate,
  GateVerdict,
  Judgement,
} from "../contracts/modules.ts";
import { FakeProfileStore, RecordingDiagnostics, transcript } from "../testing/index.ts";
import { runFastPath, type FastPathDeps } from "./fast.ts";
import { runSlowPath } from "./slow.ts";

const judgement: Judgement = {
  intent: "可能只是在确认时间",
  intentConfidence: 0.6,
  risk: "low",
  facts: ["对方：「周六有空吗」"],
  hypotheses: [],
  unknowns: [],
  action: "acknowledge",
  recommendation: "直接回答",
  nextStep: "回一句",
  stopCondition: "对方明确拒绝时停止",
};

const draft: Candidate = { text: "有空，怎么了？", reason: "直接回应", tradeoff: "略平" };

function deps(overrides: Partial<FastPathDeps> = {}) {
  const calls: string[] = [];
  const base: FastPathDeps = {
    gate: { check: () => ({ kind: "pass" }) },
    judge: {
      judge: async () => {
        calls.push("judge");
        return judgement;
      },
    },
    drafter: {
      draft: async () => {
        calls.push("draft");
        return [draft];
      },
    },
    checker: {
      check: async (_c, _j, candidates): Promise<CheckedCandidate[]> => {
        calls.push("check");
        return candidates.map((candidate) => ({ ...candidate, score: 4.2 }));
      },
    },
    profiles: new FakeProfileStore(),
    diagnostics: new RecordingDiagnostics(),
  };
  return { deps: { ...base, ...overrides }, calls };
}

describe("快路", () => {
  test("识别来的对话未核对时，先要求核对，不调用任何模块", async () => {
    const { deps: d, calls } = deps();
    const input = transcript([["other", "周六有空吗"]], { source: "ocr", confirmed: false });
    const result = await runFastPath(d, { transcript: input });
    expect(result.status).toBe("needs_review");
    expect(calls).toEqual([]);
  });

  test("空对话直接返回 empty", async () => {
    const { deps: d } = deps();
    expect((await runFastPath(d, { transcript: transcript([]) })).status).toBe("empty");
  });

  test("安全闸拦下后不调用判断、起草和检查", async () => {
    const verdict: GateVerdict = { kind: "stop_contact", quote: "请不要联系我", guidance: "停止联系" };
    const { deps: d, calls } = deps({ gate: { check: () => verdict } });
    const result = await runFastPath(d, { transcript: transcript([["other", "请不要联系我"]]) });
    expect(result).toEqual({ status: "halted", verdict });
    expect(calls).toEqual([]);
  });

  test("正常流程按 判断 → 起草 → 检查 的顺序执行", async () => {
    const { deps: d, calls } = deps();
    const result = await runFastPath(d, { transcript: transcript([["other", "周六有空吗"]]) });
    expect(calls).toEqual(["judge", "draft", "check"]);
    expect(result).toMatchObject({ status: "ok", candidates: [{ text: draft.text, score: 4.2 }] });
  });

  test("没有候选时跳过检查", async () => {
    const { deps: d, calls } = deps({ drafter: { draft: async () => [] } });
    const result = await runFastPath(d, { transcript: transcript([["other", "嗯"]]) });
    expect(calls).toEqual(["judge"]);
    expect(result).toMatchObject({ status: "ok", candidates: [] });
  });

  test("有档案时把对象和记忆带进上下文，默认目标和口吻生效", async () => {
    const profiles = new FakeProfileStore();
    await profiles.saveContact({ id: "a", name: "小A", relationship: "同事" });
    await profiles.addFact({ contactId: "a", text: "周三固定加班", origin: "user_stated", at: "2026-01-01T00:00:00Z" });
    let seen: unknown;
    const { deps: d } = deps({
      profiles,
      judge: {
        judge: async (context) => {
          seen = context;
          return judgement;
        },
      },
    });
    await runFastPath(d, { transcript: transcript([["other", "在吗"]], { contactId: "a" }) });
    expect(seen).toMatchObject({
      contact: { name: "小A" },
      facts: [{ text: "周三固定加班" }],
      goal: "reply",
      style: "steady",
    });
  });

  test("诊断事件不包含聊天原文", async () => {
    const diagnostics = new RecordingDiagnostics();
    const { deps: d } = deps({ diagnostics });
    await runFastPath(d, { transcript: transcript([["other", "周六有空吗"]]) });
    expect(JSON.stringify(diagnostics.events)).not.toContain("周六");
    expect(diagnostics.events.map((event) => event.step)).toEqual(["gate", "judge", "draft", "check", "fast_done"]);
  });
});

describe("慢路", () => {
  const reply: AdvisorReply = {
    support: "拿不准很正常",
    facts: [],
    hypotheses: [],
    unknowns: [],
    advice: "先问清楚",
    action: "今晚问一句",
    scripts: [],
    sources: ["knowledge/07"],
    memoryUsed: [],
  };

  test("纯提问也过安全闸，闸看到的是用户这句话", async () => {
    let note: string | undefined;
    const result = await runSlowPath(
      {
        gate: {
          check: (context) => {
            note = context.userNote;
            return { kind: "crisis", category: "self_harm", guidance: "先确认安全" };
          },
        },
        advisor: { advise: async () => reply },
        profiles: new FakeProfileStore(),
      },
      { history: [], message: "我不想活了" },
    );
    expect(note).toBe("我不想活了");
    expect(result.status).toBe("halted");
  });

  test("记忆提炼失败不影响回答", async () => {
    const profiles = new FakeProfileStore();
    await profiles.saveContact({ id: "a", name: "小A" });
    const result = await runSlowPath(
      {
        gate: { check: () => ({ kind: "pass" }) },
        advisor: { advise: async () => reply },
        profiles,
        memory: {
          extract: async () => {
            throw new Error("模型挂了");
          },
        },
      },
      { history: [], message: "怎么办", material: { transcript: transcript([["other", "嗯"]], { contactId: "a" }) } },
    );
    expect(result).toEqual({ status: "ok", reply, proposedFacts: [] });
  });

  test("提炼出的记忆只作为提议返回，不自动写入", async () => {
    const profiles = new FakeProfileStore();
    await profiles.saveContact({ id: "a", name: "小A" });
    const proposed = { contactId: "a", text: "不喜欢临时约", origin: "extracted" as const, at: "2026-01-01T00:00:00Z" };
    const result = await runSlowPath(
      {
        gate: { check: () => ({ kind: "pass" }) },
        advisor: { advise: async () => reply },
        profiles,
        memory: { extract: async () => [proposed] },
      },
      { history: [], message: "怎么办", material: { transcript: transcript([["other", "嗯"]], { contactId: "a" }) } },
    );
    expect(result).toMatchObject({ status: "ok", proposedFacts: [proposed] });
    expect(profiles.facts).toEqual([]);
  });
});
