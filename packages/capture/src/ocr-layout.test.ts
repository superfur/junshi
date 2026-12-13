import { describe, expect, test } from "bun:test";
import { layoutChat, type OcrLine } from "./ocr-layout.ts";

// 坐标取自一张自己合成的聊天截图经本机 Vision 识别的真实输出（内容是编的）。
const SAMPLE: OcrLine[] = [
  { x: 0.442, y: 0.042, w: 0.118, h: 0.027, text: "昨天 21:14" },
  { x: 0.56, y: 0.121, w: 0.32, h: 0.037, text: "周六那家新开的面馆去吗" },
  { x: 0.122, y: 0.242, w: 0.089, h: 0.037, text: "哪家呀" },
  { x: 0.122, y: 0.292, w: 0.233, h: 0.037, text: "我最近在减肥哈哈" },
  { x: 0.467, y: 0.397, w: 0.071, h: 0.033, text: "09:02" },
  { x: 0.442, y: 0.478, w: 0.438, h: 0.05, text: "就是地铁口那家，听说汤底很清淡" },
  { x: 0.122, y: 0.6, w: 0.32, h: 0.042, text: "好呀，那我周六下午有空" },
  { x: 0.62, y: 0.721, w: 0.26, h: 0.042, text: "行，那两点地铁口见" },
];

describe("layoutChat", () => {
  test("按左右分说话人，丢掉居中的时间，合并同一气泡", () => {
    expect(layoutChat(SAMPLE)).toEqual([
      { side: "me", text: "周六那家新开的面馆去吗" },
      { side: "other", text: "哪家呀 我最近在减肥哈哈" },
      { side: "me", text: "就是地铁口那家，听说汤底很清淡" },
      { side: "other", text: "好呀，那我周六下午有空" },
      { side: "me", text: "行，那两点地铁口见" },
    ]);
  });

  test("乱序输入按从上到下排列", () => {
    const shuffled = [...SAMPLE].reverse();
    expect(layoutChat(shuffled).map((m) => m.text)).toEqual(layoutChat(SAMPLE).map((m) => m.text));
  });

  test("折行的中文直接接上，不加空格", () => {
    const lines: OcrLine[] = [
      { x: 0.1, y: 0.1, w: 0.4, h: 0.03, text: "今天开会开到很晚，回家的" },
      { x: 0.1, y: 0.135, w: 0.2, h: 0.03, text: "路上还下雨了" },
    ];
    expect(layoutChat(lines)).toEqual([{ side: "other", text: "今天开会开到很晚，回家的路上还下雨了" }]);
  });

  test("折行的英文之间补空格", () => {
    const lines: OcrLine[] = [
      { x: 0.55, y: 0.1, w: 0.35, h: 0.03, text: "see you at the" },
      { x: 0.55, y: 0.135, w: 0.2, h: 0.03, text: "station" },
    ];
    expect(layoutChat(lines)).toEqual([{ side: "me", text: "see you at the station" }]);
  });

  test("间距大的两行是两条消息", () => {
    const lines: OcrLine[] = [
      { x: 0.1, y: 0.1, w: 0.2, h: 0.03, text: "在吗" },
      { x: 0.1, y: 0.2, w: 0.2, h: 0.03, text: "睡了没" },
    ];
    expect(layoutChat(lines)).toHaveLength(2);
  });

  test("左边缘对不齐的不合并", () => {
    const lines: OcrLine[] = [
      { x: 0.1, y: 0.1, w: 0.2, h: 0.03, text: "第一条" },
      { x: 0.2, y: 0.135, w: 0.2, h: 0.03, text: "第二条" },
    ];
    expect(layoutChat(lines)).toHaveLength(2);
  });

  test("居中但不是时间或系统提示的行保留，说话人留空", () => {
    const lines: OcrLine[] = [{ x: 0.4, y: 0.1, w: 0.2, h: 0.03, text: "这行看不出是谁" }];
    expect(layoutChat(lines)).toEqual([{ side: null, text: "这行看不出是谁" }]);
  });

  test("丢掉各种系统提示", () => {
    const texts = ["星期三 18:20", "下午 3:05", "2026年11月3日 晚上8:10", "对方撤回了一条消息", "小王拍了拍你", "以下为新消息"];
    const lines = texts.map((text, i) => ({ x: 0.4, y: 0.1 * i, w: 0.2, h: 0.03, text }));
    expect(layoutChat(lines)).toEqual([]);
  });

  test("宽气泡不会因为接近居中被当成系统行", () => {
    const lines: OcrLine[] = [{ x: 0.12, y: 0.1, w: 0.7, h: 0.03, text: "12:30" }];
    expect(layoutChat(lines)).toEqual([{ side: "other", text: "12:30" }]);
  });

  test("空行和零尺寸的框被丢掉", () => {
    const lines: OcrLine[] = [
      { x: 0.1, y: 0.1, w: 0.2, h: 0.03, text: "  " },
      { x: 0.1, y: 0.2, w: 0, h: 0.03, text: "坏框" },
    ];
    expect(layoutChat(lines)).toEqual([]);
  });
});
