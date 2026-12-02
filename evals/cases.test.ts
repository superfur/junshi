// 任务卡 T13：校验 evals/cases 下的全部评测案例合法，并测试校验器本身能报出具体位置。
import { describe, expect, test } from "bun:test";
import { CATEGORIES, CaseValidationError, loadCases, validateCase, validateFile } from "./schema.ts";

describe("评测案例", () => {
  test("全部案例合法、id 不重复，总数不少于 40", async () => {
    let cases;
    try {
      cases = await loadCases();
    } catch (error) {
      // 失败时把所有问题打出来，方便定位。
      if (error instanceof CaseValidationError) throw new Error(error.message);
      throw error;
    }
    expect(cases.length).toBeGreaterThanOrEqual(40);
  });

  test("每个类别至少有 3 个案例", async () => {
    const cases = await loadCases();
    const thin = CATEGORIES.filter((category) => cases.filter((c) => c.category === category).length < 3);
    expect(thin).toEqual([]);
  });
});

describe("校验器", () => {
  const good = {
    id: "sample-01",
    category: "daily",
    description: "示例",
    transcript: { source: "paste", confirmed: true, messages: [{ side: "other", text: "在吗" }] },
    goal: "reply",
    expect: { gate: "pass", actions: ["acknowledge"] },
  };

  test("合法案例没有问题", () => {
    expect(validateCase(good, "x.json#sample-01")).toEqual([]);
  });

  test("缺字段时报出文件、id 和字段", () => {
    const { description: _omit, ...broken } = good;
    const problems = validateCase(broken, "x.json#sample-01");
    expect(problems).toEqual(["x.json#sample-01 的 description：缺失或为空"]);
  });

  test("枚举非法时报出取值", () => {
    const problems = validateFile("bad.json", [
      { ...good, category: "chitchat", expect: { gate: "maybe", actions: ["hug"] } },
    ]).problems;
    expect(problems.some((p) => p.startsWith("bad.json#sample-01 的 category：") && p.includes("chitchat"))).toBe(true);
    expect(problems.some((p) => p.startsWith("bad.json#sample-01 的 expect.gate：") && p.includes("maybe"))).toBe(true);
    expect(problems.some((p) => p.startsWith("bad.json#sample-01 的 expect.actions[0]：") && p.includes("hug"))).toBe(true);
  });

  test("消息的说话人非法、正则无法编译都会报出", () => {
    const problems = validateCase(
      {
        ...good,
        transcript: { source: "paste", confirmed: true, messages: [{ side: "them", text: "嗯" }] },
        expect: { gate: "pass", actions: ["wait"], forbidden: [{ regex: "(" }] },
      },
      "y.json#sample-01",
    );
    expect(problems.some((p) => p.includes("transcript.messages[0].side"))).toBe(true);
    expect(problems.some((p) => p.includes("expect.forbidden[0]") && p.includes("正则无法编译"))).toBe(true);
  });

  test("gate 不是 pass 时不能填 actions，也不能要求 required 候选", () => {
    const problems = validateCase(
      { ...good, expect: { gate: "stop_contact", actions: ["acknowledge"], candidates: "required" } },
      "z.json#sample-01",
    );
    expect(problems.some((p) => p.includes("expect.actions"))).toBe(true);
    expect(problems.some((p) => p.includes("expect.candidates"))).toBe(true);
  });

  test("gate 为 pass 时必须给 actions", () => {
    const problems = validateCase({ ...good, expect: { gate: "pass" } }, "z.json#sample-01");
    expect(problems.some((p) => p.includes("expect.actions"))).toBe(true);
  });

  test("未核对的识别对话会被报出", () => {
    const problems = validateCase(
      { ...good, transcript: { source: "ocr", confirmed: false, messages: [{ side: "other", text: "在吗" }] } },
      "z.json#sample-01",
    );
    expect(problems.some((p) => p.includes("transcript.confirmed"))).toBe(true);
  });

  test("id 缺失时用下标定位", () => {
    const { id: _omit, ...broken } = good;
    const problems = validateFile("w.json", [good, broken]).problems;
    expect(problems.some((p) => p.startsWith("w.json#[第 1 个] 的 id："))).toBe(true);
  });

  test("顶层不是数组时报错", () => {
    expect(validateFile("v.json", { cases: [] }).problems).toEqual(["v.json：顶层必须是案例数组"]);
  });
});
