/**
 * 取消：流水线在每一步之前检查信号，各模块把信号交给网关，
 * 降级用的 catch（检查、路由、记忆）不得把取消吞掉。
 */
import { describe, expect, test } from "bun:test";
import { ModelError, type ModelGateway, type ModelRequest, type ModelResponse } from "../contracts/ports.ts";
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

const skill = loadSkillBundle({
  version: "test",
  core: "## 核心原则\n先接住情绪。",
  docs: [{ id: "knowledge/06", title: "邀约", summary: "想约对方时读。", body: "邀约要具体。" }],
});

const judgement = {
  intent: "可能在问时间",
  intentConfidence: null,
  risk: "low",
  facts: [],
  hypotheses: [],
  unknowns: [],
  action: "acknowledge",
  recommendation: "直接回答",
  nextStep: "回一句",
  stopCondition: "对方拒绝就停",
};

/**
 * 记录每次请求是否带了信号；当 abortOn 指定的用途被调用时，先触发取消再抛 aborted，
 * 模拟“用户在这一步进行中点了取消”。
 */
class AbortingGateway implements ModelGateway {
  readonly seen: Array<{ purpose: string; hasSignal: boolean }> = [];
  constructor(
    private readonly controller: AbortController,
    private readonly abortOn: string,
  ) {}
  async complete(request: ModelRequest): Promise<ModelResponse> {
    this.seen.push({ purpose: request.purpose, hasSignal: request.signal === this.controller.signal });
    if (request.purpose === this.abortOn) {
      this.controller.abort();
      throw new ModelError("aborted", "已取消");
    }
    const replies: Record<string, unknown> = {
      judge: judgement,
      draft: { candidates: [{ text: "有空，怎么了？", reason: "直接", tradeoff: "平" }] },
      check: { results: [{ index: 0, blocked: "none", goal: 4, expression: 4 }] },
      route: { ids: ["knowledge/06"] },
      advise: {
        support: "正常",
        facts: [],
        hypotheses: [],
        unknowns: [],
        advice: "先问清楚",
        action: "今晚问一句",
        scriptsRequested: false,
        scripts: [],
        memoryUsed: [],
      },
      memory: { facts: [] },
    };
    const json = replies[request.purpose];
    return { text: JSON.stringify(json), json, model: "fake" };
  }
}

function assemble(gateway: ModelGateway) {
  const clock = new FixedClock();
  const profiles = createProfileStore({ store: new MemoryKeyValueStore(), clock });
  const gate = createSafetyGate();
  return {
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
      advisor: createAdvisor({ gateway, skill, router: createKnowledgeRouter({ knowledge: skill.knowledge, gateway }) }),
      memory: createMemoryExtractor({ gateway, clock }),
    },
  };
}

async function abortedCode(run: Promise<unknown>): Promise<string | undefined> {
  const error = await run.then(
    () => undefined,
    (e: unknown) => e,
  );
  return error instanceof ModelError ? error.code : undefined;
}

describe("快路取消", () => {
  test("开始前已取消：不调用任何模型", async () => {
    const controller = new AbortController();
    controller.abort();
    const gateway = new AbortingGateway(controller, "none");
    const app = assemble(gateway);
    const code = await abortedCode(
      runFastPath(app.fast, { transcript: transcript([["other", "周六有空吗"]]), signal: controller.signal }),
    );
    expect(code).toBe("aborted");
    expect(gateway.seen).toEqual([]);
  });

  test("每次模型调用都带上同一个信号", async () => {
    const controller = new AbortController();
    const gateway = new AbortingGateway(controller, "none");
    const app = assemble(gateway);
    await runFastPath(app.fast, { transcript: transcript([["other", "周六有空吗"]]), signal: controller.signal });
    expect(gateway.seen).toEqual([
      { purpose: "judge", hasSignal: true },
      { purpose: "draft", hasSignal: true },
      { purpose: "check", hasSignal: true },
    ]);
  });

  test("检查进行中取消：不降级成“未评分”，而是整轮取消", async () => {
    const controller = new AbortController();
    const app = assemble(new AbortingGateway(controller, "check"));
    const code = await abortedCode(
      runFastPath(app.fast, { transcript: transcript([["other", "周六有空吗"]]), signal: controller.signal }),
    );
    expect(code).toBe("aborted");
  });
});

describe("慢路取消", () => {
  test("路由进行中取消：不退回关键词路由继续回答", async () => {
    const controller = new AbortController();
    const gateway = new AbortingGateway(controller, "route");
    const app = assemble(gateway);
    const code = await abortedCode(runSlowPath(app.slow, { history: [], message: "想约她", signal: controller.signal }));
    expect(code).toBe("aborted");
    expect(gateway.seen.map((item) => item.purpose)).toEqual(["route"]);
  });

  test("记忆提炼进行中取消：整轮取消，不当作提炼失败吞掉", async () => {
    const controller = new AbortController();
    const app = assemble(new AbortingGateway(controller, "memory"));
    await app.profiles.saveContact({ id: "a", name: "小A" });
    const code = await abortedCode(
      runSlowPath(app.slow, {
        history: [],
        message: "怎么办",
        material: { transcript: transcript([["other", "周六有空吗"]], { contactId: "a" }) },
        signal: controller.signal,
      }),
    );
    expect(code).toBe("aborted");
  });

  test("material 里的信号也会生效", async () => {
    const controller = new AbortController();
    const gateway = new AbortingGateway(controller, "none");
    const app = assemble(gateway);
    await runSlowPath(app.slow, {
      history: [],
      message: "怎么办",
      material: { transcript: transcript([["other", "周六有空吗"]]), signal: controller.signal },
    });
    expect(gateway.seen.every((item) => item.hasSignal)).toBe(true);
    expect(gateway.seen.map((item) => item.purpose)).toEqual(["route", "advise"]);
  });
});
