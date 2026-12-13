import { describe, expect, test } from "bun:test";
import { isPhoneScreenshot, trimPhoneChrome } from "./screenshot.ts";

const line = (text: string, y: number, h = 0.02) => ({ text, x: 0.1, y, w: 0.3, h });
const phone = { width: 1080, height: 2400 };

describe("isPhoneScreenshot", () => {
  test("竖长的是手机整屏截图，其余不是", () => {
    expect(isPhoneScreenshot(phone)).toBe(true);
    expect(isPhoneScreenshot({ width: 882, height: 640 })).toBe(false);
    expect(isPhoneScreenshot({ width: 600, height: 800 })).toBe(false);
    expect(isPhoneScreenshot({ width: 0, height: 800 })).toBe(false);
  });
});

describe("trimPhoneChrome", () => {
  test("去掉状态栏、标题栏和输入区里的字，留下中间的消息", () => {
    const lines = [line("9:41", 0.015), line("小林", 0.06), line("周六有空吗", 0.2), line("有呀", 0.5), line("按住 说话", 0.94)];
    expect(trimPhoneChrome(lines, phone).map((item) => item.text)).toEqual(["周六有空吗", "有呀"]);
  });
  test("跨在边界上的行保留", () => {
    const lines = [line("贴着标题栏的消息", 0.095, 0.03), line("贴着输入区的消息", 0.89, 0.03)];
    expect(trimPhoneChrome(lines, phone)).toHaveLength(2);
  });
  test("不是手机整屏截图时原样返回", () => {
    const lines = [line("顶上的字", 0.01), line("底下的字", 0.97)];
    expect(trimPhoneChrome(lines, { width: 882, height: 640 })).toEqual(lines);
  });
});
