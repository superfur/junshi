import { describe, expect, test } from "bun:test";
import type { AdvisorInput, AdvisorReply, MemoryFact } from "../contracts/modules.ts";
import { ModelError } from "../contracts/ports.ts";
import { FakeGateway, FixedClock, transcript } from "../testing/index.ts";
import { createMemoryExtractor, isNearDuplicate, MAX_EXTRACTED_FACTS } from "./memory-extractor.ts";

const NOW = "2026-05-20T12:00:00.000Z";

const input: AdvisorInput = {
  history: [{ role: "user", text: "我们上周刚确定关系" }],
  message: "她说周三都要加班，我想周三约她合适吗",
  context: {
    transcript: transcript([
      ["other", "周三又要加班到很晚"],
      ["me", "辛苦啦"],
    ]),
    contact: { id: "c1", name: "小雨", relationship: "女朋友" },
    facts: [],
    goal: "advance",
    style: "steady",
  },
};

const reply: AdvisorReply = {
  support: "能理解你想多见她。",
  facts: ["她周三要加班"],
  hypotheses: [],
  unknowns: ["她周末是否有空"],
  advice: "避开周三，改约周末。",
  action: "问她周末哪天方便。",
  scripts: [],
  sources: [],
  memoryUsed: [],
};

const existing: MemoryFact[] = [
  { id: "f1", contactId: "c1", text: "她周三固定加班", origin: "user_stated", at: "2026-05-01T00:00:00.000Z" },
];

function make(replies: ConstructorParameters<typeof FakeGateway>[0]) {
  const gateway = new FakeGateway(replies);
  const extractor = createMemoryExtractor({ gateway, clock: new FixedClock(NOW) });
  return { gateway, extractor };
}

describe("记忆提炼", () => {
  test("一次 purpose=memory 的调用，带 schema；返回提议的 origin、at、contactId 正确", async () => {
    const { gateway, extractor } = make([{ json: { facts: [{ text: "两人上周确定恋爱关系" }] } }]);
    const result = await extractor.extract(input, reply, existing);
    expect(gateway.requests).toHaveLength(1);
    const request = gateway.requests[0]!;
    expect(request.purpose).toBe("memory");
    expect(request.jsonSchema).toBeDefined();
    // 已有事实和本轮问题作为材料交给模型
    expect(request.turns[0]?.text).toContain("她周三固定加班");
    expect(request.turns[0]?.text).toContain(input.message);
    expect(result).toEqual([{ contactId: "c1", text: "两人上周确定恋爱关系", origin: "extracted", at: NOW }]);
  });

  test("没有值得记的就返回空数组", async () => {
    const { extractor } = make([{ json: { facts: [] } }]);
    expect(await extractor.extract(input, reply, existing)).toEqual([]);
  });

  test("与已有事实文字相同或高度重合的不返回，彼此重复的只留一条", async () => {
    const { extractor } = make([
      {
        json: {
          facts: [
            { text: "她周三固定加班" }, // 完全相同
            { text: "她每周三固定加班。" }, // 高度重合
            { text: "她不喜欢吃辣" },
            { text: "她不喜欢吃辣！" }, // 与上一条重复
          ],
        },
      },
    ]);
    const result = await extractor.extract(input, reply, existing);
    expect(result.map((f) => f.text)).toEqual(["她不喜欢吃辣"]);
  });

  test(`最多返回 ${MAX_EXTRACTED_FACTS} 条；空白和超长的丢弃`, async () => {
    const { extractor } = make([
      {
        json: {
          facts: [
            { text: "  " },
            { text: "长".repeat(201) },
            { text: "她养了一只猫叫团子" },
            { text: "她下个月去上海出差" },
            { text: "她对花生过敏" },
            { text: "她喜欢爬山和露营" },
          ],
        },
      },
    ]);
    const result = await extractor.extract(input, reply, []);
    expect(result.map((f) => f.text)).toEqual(["她养了一只猫叫团子", "她下个月去上海出差", "她对花生过敏"]);
  });

  test("模型输出形状不对时抛 bad_output", async () => {
    for (const json of [undefined, null, "她周三加班", { facts: "她周三加班" }, { facts: [{ text: 1 }] }, { facts: ["裸字符串"] }]) {
      const { extractor } = make([{ json }]);
      const error = await extractor.extract(input, reply, existing).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ModelError);
      expect((error as ModelError).code).toBe("bad_output");
    }
  });

  test("网关错误原样抛出", async () => {
    const { extractor } = make([new ModelError("quota", "限流", true)]);
    await expect(extractor.extract(input, reply, existing)).rejects.toMatchObject({ code: "quota" });
  });

  test("没有对象档案也没有已有事实时不调用模型，返回空", async () => {
    const { gateway, extractor } = make([]);
    const { context: _context, ...bare } = input;
    expect(await extractor.extract(bare, reply, [])).toEqual([]);
    expect(gateway.requests).toHaveLength(0);
  });

  test("只返回提议，不写入任何存储（提炼器没有存储依赖）", async () => {
    const { extractor } = make([{ json: { facts: [{ text: "她周末通常有空" }] } }]);
    const result = await extractor.extract(input, reply, existing);
    expect(result[0]).not.toHaveProperty("id");
  });
});

describe("近似重复判断", () => {
  test("相同、高重合为重复；不同或相反的事实不算", () => {
    expect(isNearDuplicate("她周三固定加班", "她周三固定加班。")).toBe(true);
    expect(isNearDuplicate("她周三固定加班", "她每周三固定加班")).toBe(true);
    expect(isNearDuplicate("她周三固定加班", "她不喜欢吃辣")).toBe(false);
    // 意思相反的新事实不能被当成重复吞掉
    expect(isNearDuplicate("她喜欢猫", "她不喜欢猫")).toBe(false);
  });
});

describe("记忆归属", () => {
  test("没有对话上下文时，用明确传入的 contactId 归属", async () => {
    const { extractor } = make([{ json: { facts: [{ text: "不喜欢临时改约" }] } }]);
    const result = await extractor.extract({ history: [], message: "她又改约了", contactId: "c-9" }, reply, []);
    expect(result).toEqual([{ contactId: "c-9", text: "不喜欢临时改约", origin: "extracted", at: NOW }]);
  });
});
