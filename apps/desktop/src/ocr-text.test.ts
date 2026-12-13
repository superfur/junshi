import { describe, expect, test } from "bun:test";
import { tidyOcrLines, tidyOcrText } from "./ocr-text.ts";

describe("tidyOcrText", () => {
  test("去掉汉字和全角标点之间的空格", () => {
    expect(tidyOcrText("周 末 有 空 吗 ， 想 去 看 那 个 展")).toBe("周末有空吗，想去看那个展");
    expect(tidyOcrText("好 的 。")).toBe("好的。");
  });
  test("汉字和英文、数字之间的空格也去掉", () => {
    expect(tidyOcrText("下 午 3 点 见")).toBe("下午3点见");
    expect(tidyOcrText("那 我 订 票 ok?")).toBe("那我订票ok?");
  });
  test("英文单词之间的空格保留", () => {
    expect(tidyOcrText("see you tomorrow")).toBe("see you tomorrow");
    expect(tidyOcrText("好 see you 明 天")).toBe("好see you明天");
  });
  test("时间里的全角冒号换成半角，句子里的冒号不动", () => {
    expect(tidyOcrText("昨 天 21 ： 07")).toBe("昨天21:07");
    expect(tidyOcrText("他 说 ： 好")).toBe("他说：好");
  });
  test("首尾空白去掉，空字符串不变", () => {
    expect(tidyOcrText("  你 好  ")).toBe("你好");
    expect(tidyOcrText("")).toBe("");
  });
});

describe("tidyOcrLines", () => {
  const size = { width: 640, height: 520 };
  const line = (text: string, x: number, y: number, w: number, h = 0.03) => ({ text, x, y, w, h });

  test("同一行里并排的碎片接成一行", () => {
    const result = tidyOcrLines([line("OK?", 0.27, 0.368, 0.041), line("好 ， 那 我 订 票", 0.112, 0.368, 0.135)], size);
    expect(result).toHaveLength(1);
    expect(result[0]!.text).toBe("好，那我订票OK?");
    expect(result[0]!.x).toBeCloseTo(0.112);
    expect(result[0]!.w).toBeCloseTo(0.199);
  });
  test("两段英文之间补空格", () => {
    const result = tidyOcrLines([line("see", 0.1, 0.2, 0.05), line("you", 0.16, 0.2, 0.05)], size);
    expect(result.map((item) => item.text)).toEqual(["see you"]);
  });
  test("同一行但隔得远的（左右两个气泡）不合并", () => {
    const result = tidyOcrLines([line("在 吗", 0.1, 0.2, 0.1), line("在 的", 0.8, 0.2, 0.1)], size);
    expect(result.map((item) => item.text)).toEqual(["在吗", "在的"]);
  });
  test("上下两行不合并", () => {
    const result = tidyOcrLines([line("第 一 行", 0.1, 0.2, 0.2), line("第 二 行", 0.1, 0.24, 0.2)], size);
    expect(result.map((item) => item.text).sort()).toEqual(["第一行", "第二行"]);
  });
  test("整理后没有文字的行丢掉", () => {
    expect(tidyOcrLines([line("   ", 0.1, 0.2, 0.2)], size)).toEqual([]);
  });
});
