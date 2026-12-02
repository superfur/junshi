import { describe, expect, test } from "bun:test";
import { parsePartialJson, partialJsonListener, pickCandidates } from "./streaming.ts";

describe("半截 JSON 解析", () => {
  test("完整 JSON 原样解析", () => {
    expect(parsePartialJson('{"a":"x","b":[1,2]}')).toEqual({ a: "x", b: [1, 2] });
  });

  test("停在字符串中间：补齐引号和括号", () => {
    expect(parsePartialJson('{"intent":"对方可能想')).toEqual({ intent: "对方可能想" });
  });

  test("停在半个键名、冒号、逗号上：退回到上一个完整字段", () => {
    expect(parsePartialJson('{"intent":"x","ris')).toEqual({ intent: "x" });
    expect(parsePartialJson('{"intent":"x","risk":')).toEqual({ intent: "x" });
    expect(parsePartialJson('{"intent":"x",')).toEqual({ intent: "x" });
  });

  test("停在半个数字、半个 null 上也能退回", () => {
    expect(parsePartialJson('{"a":"x","n":0.')).toEqual({ a: "x" });
    expect(parsePartialJson('{"a":"x","n":nu')).toEqual({ a: "x" });
  });

  test("嵌套数组里的半截对象", () => {
    expect(parsePartialJson('{"candidates":[{"text":"好啊","reason":"顺势"},{"text":"周六')).toEqual({
      candidates: [{ text: "好啊", reason: "顺势" }, { text: "周六" }],
    });
  });

  test("停在转义符上不会把补上的引号转义掉", () => {
    expect(parsePartialJson('{"a":"换行\\')).toEqual({ a: "换行" });
  });

  test("容忍代码围栏和前缀文字；没有 JSON 时返回 undefined", () => {
    expect(parsePartialJson('```json\n{"a":"x"')).toEqual({ a: "x" });
    expect(parsePartialJson("好的，")).toBeUndefined();
    expect(parsePartialJson("")).toBeUndefined();
  });
});

describe("半成品回调", () => {
  test("内容没变不重复回调；map 返回 undefined 不回调；回调抛错被吞掉", () => {
    const seen: unknown[] = [];
    const listener = partialJsonListener<{ a: string }>(
      (p) => {
        seen.push(p);
        throw new Error("界面炸了");
      },
      (json) => {
        const a = (json as { a?: unknown }).a;
        return typeof a === "string" ? { a } : undefined;
      },
    )!;
    listener("{");
    listener('{"a":"x');
    listener('{"a":"x"');
    listener('{"a":"xy');
    expect(seen).toEqual([{ a: "x" }, { a: "xy" }]);
  });

  test("没有 onPartial 时不生成监听器（网关就不必走流式）", () => {
    expect(partialJsonListener(undefined, () => 1)).toBeUndefined();
  });

  test("候选半成品只保留已有 text 的项", () => {
    expect(pickCandidates([{ text: "好", reason: "" }, { reason: "还没写 text" }, "乱入"])).toEqual([{ text: "好" }]);
  });
});
