import { describe, expect, test } from "bun:test";
import { parsePaste } from "./parse.ts";

describe("parsePaste", () => {
  test("认得我/对方，全角半角冒号都行", () => {
    const result = parsePaste("对方：周六有空吗\n我: 怎么啦\n\n  对方:想去看展  ");
    expect(result.map((m) => [m.side, m.text])).toEqual([
      ["other", "周六有空吗"],
      ["me", "怎么啦"],
      ["other", "想去看展"],
    ]);
  });

  test("认得对方昵称", () => {
    expect(parsePaste("小A：在吗", ["小A"])[0]).toMatchObject({ side: "other", text: "在吗" });
  });

  test("认不出说话人的行保留原文、说话人留空", () => {
    const result = parsePaste("路人：你好\n没有前缀的一行\n我：");
    expect(result.map((m) => [m.side, m.text])).toEqual([
      [null, "路人：你好"],
      [null, "没有前缀的一行"],
      [null, "我："],
    ]);
  });

  test("空输入返回空数组", () => {
    expect(parsePaste("  \n\n ")).toEqual([]);
  });
});
