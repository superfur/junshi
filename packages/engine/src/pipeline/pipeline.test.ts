import { describe, expect, test } from "bun:test";
import type {
  AdvisorInput,
  AdvisorReply,
  Candidate,
  CheckedCandidate,
  CheckResult,
  GateVerdict,
  Judgement,
} from "../contracts/modules.ts";
import { ModelError } from "../contracts/ports.ts";
import { FakeProfileStore, RecordingDiagnostics, transcript } from "../testing/index.ts";
import { runFastPath, type FastPathDeps } from "./fast.ts";
import { runSlowPath } from "./slow.ts";

const judgement: Judgement = {
  intent: "可能只是在确认时间",
  intentConfidence: 0.6,
  risk: "low",
  facts: [{ text: "对方问周六有没有空", quote: "周六有空吗" }],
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
      check: async (_c, _j, candidates): Promise<CheckResult> => {
        calls.push("check");
        return { status: "checked", candidates: candidates.map((candidate): CheckedCandidate => ({ ...candidate, score: 4.2 })) };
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
    expect(result).toMatchObject({ status: "ok", check: "checked", candidates: [{ text: draft.text, score: 4.2 }] });
  });

  test("没有候选时跳过检查", async () => {
    const { deps: d, calls } = deps({ drafter: { draft: async () => [] } });
    const result = await runFastPath(d, { transcript: transcript([["other", "嗯"]]) });
    expect(calls).toEqual(["judge"]);
    expect(result).toMatchObject({ status: "ok", check: "skipped", candidates: [] });
  });

  test("进度回调：判断、起草完成时各报一次，且在检查之前", async () => {
    const { deps: d, calls } = deps();
    const seen: string[] = [];
    await runFastPath(d, {
      transcript: transcript([["other", "周六有空吗"]]),
      onProgress: (p) => {
        seen.push(`${p.stage}@${calls.length}`);
        if (p.stage === "drafted") expect(p.drafts).toEqual([draft]);
      },
    });
    expect(seen).toEqual(["judged@1", "drafted@2"]);
  });

  test("没有候选时只报 judged；回调抛错不影响结果", async () => {
    const { deps: d } = deps({ drafter: { draft: async () => [] } });
    const seen: string[] = [];
    const result = await runFastPath(d, {
      transcript: transcript([["other", "嗯"]]),
      onProgress: (p) => {
        seen.push(p.stage);
        throw new Error("界面炸了");
      },
    });
    expect(seen).toEqual(["judged"]);
    expect(result.status).toBe("ok");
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

describe("契约补充", () => {
  test("检查失败时结果标为 failed，并写进诊断", async () => {
    const diagnostics = new RecordingDiagnostics();
    const { deps: d } = deps({
      diagnostics,
      checker: {
        check: async (_c, _j, candidates): Promise<CheckResult> => ({
          status: "failed",
          candidates: candidates.map((candidate): CheckedCandidate => ({ ...candidate, score: null })),
        }),
      },
    });
    const result = await runFastPath(d, { transcript: transcript([["other", "周六有空吗"]]) });
    expect(result).toMatchObject({ status: "ok", check: "failed", candidates: [{ text: draft.text, score: null }] });
    expect(diagnostics.events.at(-1)).toMatchObject({ step: "fast_done", data: { check: "failed" } });
  });

  test("慢路只指定对象、不带对话材料：档案与记忆交给军师，提炼的记忆归属该对象", async () => {
    const profiles = new FakeProfileStore();
    await profiles.saveContact({ id: "a", name: "小A" });
    await profiles.addFact({ contactId: "a", text: "周三固定加班", origin: "user_stated", at: "2026-01-01T00:00:00Z" });
    let seen: AdvisorInput | undefined;
    const result = await runSlowPath(
      {
        gate: { check: () => ({ kind: "pass" }) },
        advisor: {
          advise: async (input) => {
            seen = input;
            return slowReply;
          },
        },
        profiles,
        memory: {
          extract: async (input) => [{ contactId: input.contactId!, text: "不喜欢临时约", origin: "extracted", at: "x" }],
        },
      },
      { history: [], message: "她又说周三没空", contactId: "a", wantScripts: false },
    );
    expect(seen).toMatchObject({ contactId: "a", wantScripts: false, context: { contact: { name: "小A" }, facts: [{ text: "周三固定加班" }] } });
    expect(result).toMatchObject({ status: "ok", proposedFacts: [{ contactId: "a" }] });
  });

  test("慢路没有对象也没有材料时，不把空上下文交给军师", async () => {
    let seen: AdvisorInput | undefined;
    await runSlowPath(
      {
        gate: { check: () => ({ kind: "pass" }) },
        advisor: {
          advise: async (input) => {
            seen = input;
            return slowReply;
          },
        },
        profiles: new FakeProfileStore(),
      },
      { history: [], message: "怎么判断一个人是不是认真的" },
    );
    expect(seen?.context).toBeUndefined();
    expect(seen?.contactId).toBeUndefined();
    expect(seen?.wantScripts).toBeUndefined();
  });
});

const slowReply: AdvisorReply = {
  support: "正常",
  facts: [],
  hypotheses: [],
  unknowns: [],
  advice: "先别急",
  action: "观察一周",
  scripts: [],
  sources: [],
  memoryUsed: [],
};

describe("流式进度", () => {
  test("快路按 judging → judged → drafting → drafted 的顺序上报，都在检查之前", async () => {
    const { deps: d, calls } = deps({
      judge: {
        judge: async (_c, options) => {
          options?.onPartial?.({ intent: "可能" });
          options?.onPartial?.({ intent: "可能只是", risk: "low" });
          calls.push("judge");
          return judgement;
        },
      },
      drafter: {
        draft: async (_c, _j, options) => {
          options?.onPartial?.([{ text: "有空" }]);
          calls.push("draft");
          return [draft];
        },
      },
    });
    const seen: string[] = [];
    await runFastPath(d, {
      transcript: transcript([["other", "周六有空吗"]]),
      onProgress: (p) => seen.push(`${p.stage}@${calls.length}`),
    });
    expect(seen).toEqual(["judging@0", "judging@0", "judged@1", "drafting@1", "drafted@2"]);
    expect(calls).toEqual(["judge", "draft", "check"]);
  });

  test("没传 onProgress 时不向模块要半成品", async () => {
    let options: unknown = "未调用";
    const { deps: d } = deps({
      judge: {
        judge: async (_c, o) => {
          options = o;
          return judgement;
        },
      },
    });
    await runFastPath(d, { transcript: transcript([["other", "周六有空吗"]]) });
    expect(options).toBeUndefined();
  });

  test("取消之后晚到的半成品不再上报", async () => {
    const controller = new AbortController();
    const seen: string[] = [];
    const { deps: d } = deps({
      judge: {
        judge: async (_c, options) => {
          options?.onPartial?.({ intent: "一" });
          controller.abort();
          options?.onPartial?.({ intent: "二" });
          return judgement;
        },
      },
    });
    await expect(
      runFastPath(d, { transcript: transcript([["other", "周六有空吗"]]), signal: controller.signal, onProgress: (p) => seen.push(p.stage) }),
    ).rejects.toBeDefined();
    expect(seen).toEqual(["judging"]);
  });

  test("慢路先报 advising 半成品，再在提炼记忆之前报 advised", async () => {
    const profiles = new FakeProfileStore();
    await profiles.saveContact({ id: "a", name: "小A" });
    const order: string[] = [];
    const reply: AdvisorReply = {
      support: "别急",
      facts: [],
      hypotheses: [],
      unknowns: [],
      advice: "问清楚",
      action: "今晚问",
      scripts: [],
      sources: [],
      memoryUsed: [],
    };
    const result = await runSlowPath(
      {
        gate: { check: () => ({ kind: "pass" }) },
        advisor: {
          advise: async (_input, options) => {
            options?.onPartial?.({ support: "别" });
            return reply;
          },
        },
        profiles,
        memory: {
          extract: async () => {
            order.push("memory");
            return [];
          },
        },
      },
      { history: [], message: "怎么办", contactId: "a", onProgress: (p) => order.push(p.stage) },
    );
    expect(result.status).toBe("ok");
    expect(order).toEqual(["advising", "advised", "memory"]);
  });
});

describe("流水线重试", () => {
  test("判断第一次输出不合法时重试一次，后续照常", async () => {
    let attempts = 0;
    const { deps: d, calls } = deps({
      judge: {
        judge: async () => {
          attempts++;
          if (attempts === 1) throw new ModelError("bad_output", "缺少必填字段：action");
          calls.push("judge");
          return judgement;
        },
      },
    });
    const result = await runFastPath(d, { transcript: transcript([["other", "周六有空吗"]]) });
    expect(attempts).toBe(2);
    expect(calls).toEqual(["judge", "draft", "check"]);
    expect(result.status).toBe("ok");
  });

  test("军师连续两次输出不合法：报错，不编造回答", async () => {
    let attempts = 0;
    const error = new ModelError("bad_output", "第二次也不对");
    await expect(
      runSlowPath(
        {
          gate: { check: () => ({ kind: "pass" }) },
          advisor: {
            advise: async () => {
              attempts++;
              throw attempts === 1 ? new ModelError("bad_output", "第一次") : error;
            },
          },
          profiles: new FakeProfileStore(),
        },
        { history: [], message: "怎么办" },
      ),
    ).rejects.toBe(error);
    expect(attempts).toBe(2);
  });
});
