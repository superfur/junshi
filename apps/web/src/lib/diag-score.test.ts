import { describe, expect, test } from "bun:test";
import { scoreSample, type SampleMessage } from "./diag-score.ts";

const expected: SampleMessage[] = [
  { side: "other", text: "周六有空吗" },
  { side: "me", text: "有呀，几点?" },
];

describe("scoreSample", () => {
  test("全对", () => {
    expect(scoreSample(expected, expected)).toEqual({ total: 2, textOk: 2, sideOk: 2, extra: 0 });
  });
  test("空白和中英文标点的写法不算错", () => {
    const got: SampleMessage[] = [
      { side: "other", text: "周六 有空吗" },
      { side: "me", text: "有呀,几点？" },
    ];
    expect(scoreSample(expected, got)).toMatchObject({ textOk: 2, sideOk: 2 });
  });
  test("说话人错、认错字、多认出一条分别计数", () => {
    const got: SampleMessage[] = [
      { side: "me", text: "周六有空吗" },
      { side: "me", text: "有呀，儿点？" },
      { side: null, text: "9:41" },
    ];
    expect(scoreSample(expected, got)).toEqual({ total: 2, textOk: 1, sideOk: 0, extra: 2 });
  });
  test("重复的消息各算一条", () => {
    const twice: SampleMessage[] = [
      { side: "other", text: "好" },
      { side: "other", text: "好" },
    ];
    expect(scoreSample(twice, [{ side: "other", text: "好" }])).toMatchObject({ textOk: 1, extra: 0 });
  });
});
