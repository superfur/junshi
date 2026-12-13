import { describe, expect, test } from "bun:test";
import { boxesToLines, MAX_LINES, mergeRowRects, parseOcrLines, rectOfBox, type RecognizedBox } from "./ocr-boxes.ts";

const box = (text: string, left: number, top: number, right: number, bottom: number, mean = 0.99): RecognizedBox => ({
  text,
  mean,
  box: [
    [left, top],
    [right, top],
    [right, bottom],
    [left, bottom],
  ],
});

describe("boxesToLines", () => {
  const size = { width: 800, height: 400 };

  test("像素四边形换成归一化的矩形", () => {
    const [line] = boxesToLines([box("周六见", 80, 40, 240, 60, 0.97)], size);
    expect(line).toMatchObject({ text: "周六见", confidence: 0.97 });
    expect(line!.x).toBeCloseTo(0.1);
    expect(line!.y).toBeCloseTo(0.1);
    expect(line!.w).toBeCloseTo(0.2);
    expect(line!.h).toBeCloseTo(0.05);
  });
  test("歪的四边形取外接矩形", () => {
    const [line] = boxesToLines(
      [
        {
          text: "斜的",
          mean: 0.9,
          box: [
            [80, 44],
            [240, 40],
            [242, 60],
            [82, 64],
          ],
        },
      ],
      size,
    );
    expect(line!.x).toBeCloseTo(0.1);
    expect(line!.y).toBeCloseTo(0.1);
    expect(line!.w).toBeCloseTo(0.2025);
    expect(line!.h).toBeCloseTo(0.06);
  });
  test("超出图片的坐标收回到边界内", () => {
    const [line] = boxesToLines([box("贴边", -4, -2, 808, 20)], size);
    expect(line).toMatchObject({ x: 0, y: 0, w: 1 });
    expect(line!.h).toBeCloseTo(0.05);
  });
  test("空文字和没有面积的框丢掉", () => {
    expect(boxesToLines([box("  ", 0, 0, 10, 10), box("线", 10, 10, 10, 30)], size)).toEqual([]);
  });
  test("图片尺寸不对时返回空", () => {
    expect(boxesToLines([box("字", 0, 0, 10, 10)], { width: 0, height: 400 })).toEqual([]);
  });
});

describe("mergeRowRects", () => {
  const rect = (x: number, y: number, w: number, h = 16) => ({ x, y, w, h });

  test("同一行里挨着的几段合成一个，成员按从左到右", () => {
    const groups = mergeRowRects([rect(150, 100, 30), rect(70, 100, 30), rect(104, 101, 40)]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.members).toEqual([1, 2, 0]);
    expect(groups[0]!.rect).toEqual({ x: 70, y: 100, w: 110, h: 17 });
  });
  test("互相重叠的两段也合并", () => {
    const groups = mergeRowRects([rect(70, 100, 80), rect(140, 100, 90)]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.rect).toEqual({ x: 70, y: 100, w: 160, h: 16 });
  });
  test("同一行但隔得远的（左右两个气泡）不合并", () => {
    expect(mergeRowRects([rect(70, 100, 60), rect(400, 100, 60)])).toHaveLength(2);
  });
  test("上下两行不合并", () => {
    expect(mergeRowRects([rect(70, 100, 200), rect(70, 122, 200)])).toHaveLength(2);
  });
  test("没有面积的框丢掉", () => {
    expect(mergeRowRects([rect(70, 100, 0), rect(70, 100, 20, 0)])).toEqual([]);
  });
});

describe("rectOfBox", () => {
  test("取四边形的外接矩形", () => {
    expect(
      rectOfBox([
        [80, 44],
        [240, 40],
        [242, 60],
        [82, 64],
      ]),
    ).toEqual({ x: 80, y: 40, w: 162, h: 24 });
  });
});

describe("parseOcrLines", () => {
  const good = { text: "好的", x: 0.1, y: 0.2, w: 0.3, h: 0.05, confidence: 0.9 };

  test("形状正确的原样通过，多余的字段丢掉", () => {
    expect(parseOcrLines([{ ...good, extra: "x" }])).toEqual([good]);
  });
  test("没有置信度也可以", () => {
    const { confidence: _, ...rest } = good;
    expect(parseOcrLines([rest])).toEqual([rest]);
  });
  test("不是数组、条目不是对象、字段类型不对：整体拒收", () => {
    expect(parseOcrLines(undefined)).toBeUndefined();
    expect(parseOcrLines("lines")).toBeUndefined();
    expect(parseOcrLines([null])).toBeUndefined();
    expect(parseOcrLines([{ ...good, text: 1 }])).toBeUndefined();
    expect(parseOcrLines([{ ...good, x: "0.1" }])).toBeUndefined();
  });
  test("坐标越界或不是有限数：整体拒收", () => {
    expect(parseOcrLines([{ ...good, x: 1.2 }])).toBeUndefined();
    expect(parseOcrLines([{ ...good, h: Number.NaN }])).toBeUndefined();
    expect(parseOcrLines([{ ...good, y: -0.1 }])).toBeUndefined();
  });
  test("行数或单行长度离谱：整体拒收", () => {
    expect(parseOcrLines(new Array(MAX_LINES + 1).fill(good))).toBeUndefined();
    expect(parseOcrLines([{ ...good, text: "字".repeat(2001) }])).toBeUndefined();
  });
  test("空数组是合法的（图里没有字）", () => {
    expect(parseOcrLines([])).toEqual([]);
  });
});
