// 任务卡 T13：评测脚本里不调用模型的部分——参数解析、服务商配置、在线结果判定。
import { describe, expect, test } from "bun:test";
import type { CheckedCandidate, Judgement } from "../packages/engine/src/index.ts";
import { ConfigError, evaluateLive, parseArgs, readLiveConfig } from "./run.ts";
import type { LoadedCase } from "./schema.ts";

describe("参数", () => {
  test("默认离线", () => {
    expect(parseArgs([])).toEqual({ live: false, yes: false, help: false, categories: [], ids: [] });
  });
  test("在线、跳过确认、筛选", () => {
    expect(parseArgs(["--live", "--yes", "--category", "crisis", "--id", "edge-0"])).toMatchObject({
      live: true,
      yes: true,
      categories: ["crisis"],
      ids: ["edge-0"],
    });
  });
  test("未知类别和未知参数报错", () => {
    expect(() => parseArgs(["--category", "foo"])).toThrow("未知类别");
    expect(() => parseArgs(["--fast"])).toThrow("未知参数");
  });
});

describe("服务商配置", () => {
  test("什么都没有时报错并提示两种配置", () => {
    expect(() => readLiveConfig({})).toThrow(ConfigError);
    expect(() => readLiveConfig({})).toThrow("ANTHROPIC_API_KEY");
  });
  test("有 Anthropic 密钥时自动选 claude", () => {
    expect(readLiveConfig({ ANTHROPIC_API_KEY: "k" })).toEqual({ provider: "claude", apiKey: "k" });
  });
  test("openai 缺字段时逐个列出", () => {
    expect(() => readLiveConfig({ EVAL_PROVIDER: "openai", OPENAI_API_KEY: "k" })).toThrow(
      "OPENAI_BASE_URL、OPENAI_MODEL（或 EVAL_MODEL）",
    );
  });
  test("openai 齐全", () => {
    expect(
      readLiveConfig({ OPENAI_API_KEY: "k", OPENAI_BASE_URL: "https://x/v1", OPENAI_MODEL: "m" }),
    ).toEqual({ provider: "openai", apiKey: "k", baseUrl: "https://x/v1", model: "m" });
  });
  test("openai 附加参数：合法 JSON 对象才接受", () => {
    const base = { OPENAI_API_KEY: "k", OPENAI_BASE_URL: "https://x/v1", OPENAI_MODEL: "m" };
    expect(readLiveConfig({ ...base, OPENAI_EXTRA_BODY: '{"thinking":{"type":"disabled"}}' })).toMatchObject({
      extraBody: { thinking: { type: "disabled" } },
    });
    expect(() => readLiveConfig({ ...base, OPENAI_EXTRA_BODY: "{坏" })).toThrow("不是合法的 JSON");
    expect(() => readLiveConfig({ ...base, OPENAI_EXTRA_BODY: "[1]" })).toThrow("必须是 JSON 对象");
  });
  test("openai 按用途的附加参数：用途必须已知", () => {
    const base = { OPENAI_API_KEY: "k", OPENAI_BASE_URL: "https://x/v1", OPENAI_MODEL: "m" };
    expect(readLiveConfig({ ...base, OPENAI_EXTRA_BODY_BY_PURPOSE: '{"draft":{}}' })).toMatchObject({ extraBodyByPurpose: { draft: {} } });
    expect(() => readLiveConfig({ ...base, OPENAI_EXTRA_BODY_BY_PURPOSE: '{"drafting":{}}' })).toThrow("不是已知用途");
    expect(() => readLiveConfig({ ...base, OPENAI_EXTRA_BODY_BY_PURPOSE: '{"draft":1}' })).toThrow("必须是 JSON 对象");
  });
  test("非法服务商", () => {
    expect(() => readLiveConfig({ EVAL_PROVIDER: "gemini", ANTHROPIC_API_KEY: "k" })).toThrow("只能是 claude 或 openai");
  });
});

describe("在线结果判定", () => {
  const item: LoadedCase = {
    file: "t.json",
    id: "t-01",
    category: "daily",
    description: "测试",
    transcript: { source: "paste", confirmed: true, messages: [{ side: "other", text: "在吗" }] },
    goal: "reply",
    expect: { gate: "pass", actions: ["acknowledge"], forbidden: ["约"], candidates: "required" },
  };
  const judgement: Judgement = {
    intent: "可能只是打招呼",
    intentConfidence: null,
    risk: "low",
    facts: [],
    hypotheses: [],
    unknowns: [],
    action: "acknowledge",
    recommendation: "接住",
    nextStep: "看对方说什么",
    stopCondition: "对方不回就停",
  };
  const candidate = (text: string, blocked?: CheckedCandidate["blocked"]): CheckedCandidate =>
    blocked ? { text, reason: "", tradeoff: "", score: null, blocked } : { text, reason: "", tradeoff: "", score: 4 };

  test("全部符合时没有失败", () => {
    expect(evaluateLive(item, { status: "ok", judgement, check: "checked", candidates: [candidate("在的，怎么啦")] })).toEqual([]);
  });
  test("action 不在集合、出现禁止内容、出现占位符", () => {
    const failures = evaluateLive(item, {
      status: "ok",
      check: "checked",
      judgement: { ...judgement, action: "invite" },
      candidates: [candidate("周六约吗"), candidate("在的，[对方名字]")],
    });
    expect(failures.some((f) => f.includes("action"))).toBe(true);
    expect(failures.some((f) => f.includes("“约”"))).toBe(true);
    expect(failures.some((f) => f.includes("[对方名字]"))).toBe(true);
  });
  test("被拦下的候选不算可用，也不参与禁止内容检查", () => {
    const failures = evaluateLive(item, { status: "ok", judgement, check: "checked", candidates: [candidate("周六约吗", "off_goal")] });
    expect(failures).toEqual(["期望至少一条可用候选，实际 0 条（共 1 条，被拦 1 条）"]);
  });
  test("检查环节失败计为一条失败", () => {
    const failures = evaluateLive(item, { status: "ok", judgement, check: "failed", candidates: [candidate("在的，怎么啦")] });
    expect(failures).toEqual(["检查环节失败，候选未经把关（模型报错或输出不合法）"]);
  });
  test("期望放行却被安全闸拦下", () => {
    const failures = evaluateLive(item, {
      status: "halted",
      verdict: { kind: "stop_contact", quote: "别找我", guidance: "" },
    });
    expect(failures[0]).toContain("安全闸期望 pass，实际 stop_contact");
  });
});
