import { describe, expect, test } from "bun:test";
import { parseNativeOutput, windowIdFromSourceId } from "./native.ts";

describe("parseNativeOutput", () => {
  test("取最后一行 JSON", () => {
    expect(parseNativeOutput('日志\n{"ok":true,"accessibility":false}\n')).toEqual({ ok: true, accessibility: false });
  });
  test("没有合法结果时返回 undefined", () => {
    expect(parseNativeOutput("")).toBeUndefined();
    expect(parseNativeOutput('{"no":"ok"}')).toBeUndefined();
    expect(parseNativeOutput("{坏的")).toBeUndefined();
  });
});

describe("windowIdFromSourceId", () => {
  test("取出窗口编号", () => {
    expect(windowIdFromSourceId("window:12345:0")).toBe(12345);
  });
  test("不是窗口来源时返回 undefined", () => {
    expect(windowIdFromSourceId("screen:1:0")).toBeUndefined();
    expect(windowIdFromSourceId("window:abc:0")).toBeUndefined();
    expect(windowIdFromSourceId("window:0:0")).toBeUndefined();
  });
});
