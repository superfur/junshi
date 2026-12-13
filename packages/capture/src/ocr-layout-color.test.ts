import { describe, expect, test } from "bun:test";
import { boxesToLines, parseOcrLines, toRgb } from "./ocr-boxes.ts";
import { layoutChat, type OcrLine, type Rgb } from "./ocr-layout.ts";

// 模拟手机上的聊天：气泡很宽，写满的行左右留白差不多。内容是编的。
const WHITE: Rgb = [255, 255, 255];
const GREEN: Rgb = [149, 236, 105];
const line = (text: string, x: number, y: number, w: number, bg?: Rgb): OcrLine => ({ text, x, y, w, h: 0.02, ...(bg ? { bg } : {}) });

describe("layoutChat：用气泡底色分说话人", () => {
  test("写满一行的宽气泡按底色归队，不按左右留白猜", () => {
    const messages = layoutChat([
      line("在吗", 0.19, 0.1, 0.1, WHITE),
      line("在的", 0.71, 0.15, 0.1, GREEN),
      // 对方的长消息：左右留白几乎一样，光看位置会被猜成“我”。
      line("对了你上次说的那家咖啡店叫什么来着我想带朋友去", 0.19, 0.2, 0.66, WHITE),
      // 我的长消息：同样的位置，底色是绿的。
      line("叫半日闲在武康路一百二十八号二楼靠窗的位置最好", 0.17, 0.25, 0.64, GREEN),
    ]);
    expect(messages.map((m) => m.side)).toEqual(["other", "me", "other", "me"]);
  });

  test("我发的折行消息：各行接成一条，最后一行虽然靠左也算我的", () => {
    const messages = layoutChat([
      line("周六有空吗", 0.19, 0.1, 0.24, WHITE),
      line("有呀", 0.71, 0.15, 0.1, GREEN),
      line("我想了想还是觉得上次那件事应该当面跟你说清", 0.19, 0.2, 0.62, GREEN),
      line("楚比较好", 0.19, 0.224, 0.12, GREEN),
    ]);
    expect(messages).toEqual([
      { side: "other", text: "周六有空吗" },
      { side: "me", text: "有呀" },
      { side: "me", text: "我想了想还是觉得上次那件事应该当面跟你说清楚比较好" },
    ]);
  });

  test("上下紧挨、左边对齐但底色不同的两行不接在一起", () => {
    const messages = layoutChat([
      line("好的", 0.19, 0.1, 0.1, WHITE),
      line("收到", 0.71, 0.13, 0.1, GREEN),
      line("这是对方写满一行的一条比较长的消息内容在这里", 0.19, 0.2, 0.62, WHITE),
      line("这是我紧跟着发的另一条同样写满一行的消息内容", 0.19, 0.224, 0.62, GREEN),
    ]);
    expect(messages.map((m) => m.side)).toEqual(["other", "me", "other", "me"]);
    expect(messages).toHaveLength(4);
  });

  test("只认出一种底色时：同色归这一方，不同色归另一方", () => {
    const messages = layoutChat([
      line("嗯嗯", 0.19, 0.1, 0.1, WHITE),
      line("这是对方写满一行的一条比较长的消息内容在这里", 0.19, 0.2, 0.62, WHITE),
      line("这是我写满一行的一条比较长的消息内容也在这里", 0.19, 0.3, 0.62, GREEN),
    ]);
    expect(messages.map((m) => m.side)).toEqual(["other", "other", "me"]);
  });

  test("没有可靠的短气泡可参照时，保持按位置猜", () => {
    const messages = layoutChat([line("这是一条写满一行的比较长的消息内容在这里啊", 0.12, 0.2, 0.62, GREEN)]);
    expect(messages.map((m) => m.side)).toEqual(["other"]);
  });

  test("两方底色几乎一样时不用颜色，保持按位置猜", () => {
    const messages = layoutChat([
      line("在吗", 0.19, 0.1, 0.1, [250, 250, 250]),
      line("在的", 0.71, 0.15, 0.1, [245, 245, 245]),
      line("这是一条写满一行的比较长的消息内容在这里啊啊", 0.22, 0.2, 0.62, [250, 250, 250]),
    ]);
    // 右边留白 0.16 小于左边 0.22，按位置猜是“我”。
    expect(messages.map((m) => m.side)).toEqual(["other", "me", "me"]);
  });

  test("居中的时间行照旧丢掉，不受底色影响", () => {
    const messages = layoutChat([
      line("昨天 21:07", 0.43, 0.05, 0.14, [237, 237, 237]),
      line("在吗", 0.19, 0.1, 0.1, WHITE),
    ]);
    expect(messages).toEqual([{ side: "other", text: "在吗" }]);
  });
});

describe("底色的转换与校验", () => {
  test("toRgb：取前三个数，四舍五入并收到 0–255", () => {
    expect(toRgb([149.4, 236.6, 105, 255])).toEqual([149, 237, 105]);
    expect(toRgb([-3, 300, 12])).toEqual([0, 255, 12]);
  });
  test("toRgb：形状不对就当作没有", () => {
    expect(toRgb(undefined)).toBeUndefined();
    expect(toRgb([1, 2])).toBeUndefined();
    expect(toRgb([1, "2", 3])).toBeUndefined();
    expect(toRgb([1, Number.NaN, 3])).toBeUndefined();
  });
  test("boxesToLines 带上模型给的底色", () => {
    const [result] = boxesToLines(
      [
        {
          text: "好的",
          mean: 0.9,
          box: [
            [10, 10],
            [50, 10],
            [50, 30],
            [10, 30],
          ],
          style: { bg: [149, 236, 105], text: [0, 0, 0] },
        },
      ],
      { width: 100, height: 100 },
    );
    expect(result!.bg).toEqual([149, 236, 105]);
  });
  test("parseOcrLines 保留合法的底色，丢掉不合法的（不因此拒收整行）", () => {
    const base = { text: "好的", x: 0.1, y: 0.2, w: 0.3, h: 0.05 };
    expect(parseOcrLines([{ ...base, bg: [1, 2, 3] }])).toEqual([{ ...base, bg: [1, 2, 3] }]);
    expect(parseOcrLines([{ ...base, bg: "green" }])).toEqual([base]);
  });
});
