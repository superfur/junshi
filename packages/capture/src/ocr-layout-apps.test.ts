import { describe, expect, test } from "bun:test";
import { layoutChat, type OcrLine, type Rgb } from "./ocr-layout.ts";

// 小红书、抖音私信和几款交友软件里常见、但不是聊天消息的东西。内容是编的。
const GRAY: Rgb = [233, 235, 238];
const BLUE: Rgb = [23, 134, 255];
const PAGE: Rgb = [255, 255, 255];
const msg = (text: string, x: number, y: number, w: number, bg?: Rgb): OcrLine => ({ text, x, y, w, h: 0.02, ...(bg ? { bg } : {}) });
/** 居中的一行（时间、提示），字比消息小。 */
const centered = (text: string, y: number, w: number): OcrLine => ({ text, x: (1 - w) / 2, y, w, h: 0.014, bg: PAGE });
/** 我方消息下面靠右的状态小字。 */
const status = (text: string, y: number): OcrLine => ({ text, x: 0.74, y, w: 0.07, h: 0.014, bg: PAGE });

const chat = [msg("周六有空吗", 0.19, 0.3, 0.24, GRAY), msg("有呀", 0.71, 0.35, 0.1, BLUE)];
const texts = (lines: OcrLine[]) => layoutChat(lines).map((m) => m.text);

describe("layoutChat：英文界面的时间分隔", () => {
  test.each(["Today 9:41 PM", "Yesterday 10:15 AM", "Yesterday", "Mon 9:41 AM", "Monday", "9:41 PM", "Dec 5, 9:41 PM", "December 5, 2026", "Sat, Dec 5 at 9:41 PM", "12/5/26", "12/5/2026, 9:41 PM"])(
    "丢掉“%s”",
    (text) => {
      expect(texts([centered(text, 0.2, 0.2), ...chat])).toEqual(["周六有空吗", "有呀"]);
    },
  );
  test("不居中的同样文字是消息，保留", () => {
    expect(texts([msg("Yesterday", 0.19, 0.2, 0.16, GRAY), ...chat])).toEqual(["Yesterday", "周六有空吗", "有呀"]);
  });
});

describe("layoutChat：中文时间的其他写法", () => {
  test.each(["上午 09:02", "昨天 下午 3:20", "星期四 21:07", "12月5日 21:07", "2026年12月5日 21:07"])("丢掉“%s”", (text) => {
    expect(texts([centered(text, 0.2, 0.2), ...chat])).toEqual(["周六有空吗", "有呀"]);
  });
});

describe("layoutChat：配对、关注和防骗提示", () => {
  test.each(["You matched with Lin on 12/1/26", "你们在12月1日配对成功", "你们已互相关注，可以开始聊天了", "你们已成为好友，现在可以开始聊天了"])("丢掉“%s”", (text) => {
    expect(texts([centered(text, 0.2, 0.46), ...chat])).toEqual(["周六有空吗", "有呀"]);
  });
  test("占满一行的防骗提醒也丢掉（比一般的居中短行宽）", () => {
    expect(texts([centered("请勿轻信转账、投资等信息，谨防受骗", 0.2, 0.62), ...chat])).toEqual(["周六有空吗", "有呀"]);
  });
  test("认不出的居中提示留下、不标说话人，由用户在核对页删", () => {
    expect(layoutChat([centered("对方开启了朋友验证", 0.2, 0.3), ...chat])[0]).toEqual({ side: null, text: "对方开启了朋友验证" });
  });
  test("气泡里的消息提到同样的词不受影响", () => {
    expect(texts([msg("我们算配对成功了吗", 0.19, 0.2, 0.36, GRAY), ...chat])[0]).toBe("我们算配对成功了吗");
  });
});

describe("layoutChat：送达和已读状态", () => {
  test.each(["已读", "未读", "已送达", "送达", "Sent", "Delivered", "Read", "Seen", "已读 21:08"])("丢掉我方消息下面的“%s”", (text) => {
    expect(texts([...chat, status(text, 0.375)])).toEqual(["周六有空吗", "有呀"]);
  });
  test("和消息一样大的“已读”是对方真的发了这两个字，保留", () => {
    expect(texts([...chat, msg("已读", 0.19, 0.4, 0.1, GRAY)])).toEqual(["周六有空吗", "有呀", "已读"]);
  });
  test("字号看不出差别时，靠右且不在我方气泡里的状态也丢掉", () => {
    const sameSize: OcrLine = { text: "已读", x: 0.74, y: 0.375, w: 0.07, h: 0.02, bg: PAGE };
    expect(texts([...chat, sameSize])).toEqual(["周六有空吗", "有呀"]);
  });
  test("我在气泡里发的“已读”两个字是消息，保留", () => {
    expect(texts([...chat, msg("已读", 0.71, 0.4, 0.1, BLUE)])).toEqual(["周六有空吗", "有呀", "已读"]);
  });
  test("状态小字不会带偏我方的气泡底色", () => {
    // 我方只有一条短消息加一行状态小字；后面那条写满一行的蓝色消息应当归我。
    const messages = layoutChat([
      ...chat,
      status("已读", 0.375),
      msg("这是我写满一行的一条比较长的消息内容也在这里", 0.19, 0.5, 0.62, BLUE),
      msg("这是对方写满一行的一条比较长的消息内容在这里", 0.19, 0.6, 0.62, GRAY),
    ]);
    expect(messages.map((m) => m.side)).toEqual(["other", "me", "me", "other"]);
  });
});
