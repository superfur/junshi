/**
 * 诊断用的示例截图：在画布上画一张仿手机聊天界面的整屏图（1080×2400），内容是编的。
 * 用它在真机上量识别速度和准确率，不需要任何真实聊天截图。
 */
import type { SampleMessage } from "./diag-score.ts";

type Row = { kind: "time"; text: string } | { kind: "other" | "me"; lines: string[] };

const ROWS: readonly Row[] = [
  { kind: "time", text: "昨天 21:07" },
  { kind: "other", lines: ["周末有空吗，想去看那个展"] },
  { kind: "me", lines: ["周六可以，下午3点以后"] },
  { kind: "other", lines: ["对了你上次说的那家咖啡店叫什么来着"] },
  { kind: "me", lines: ["叫半日闲，在武康路128号"] },
  { kind: "time", text: "09:02" },
  { kind: "other", lines: ["收到！那到时候见啦"] },
  { kind: "me", lines: ["行，see you 周六"] },
  { kind: "other", lines: ["这条消息比较长，用来看看折成两行的气", "泡会不会被接成同一条"] },
  { kind: "me", lines: ["我想了想还是觉得上次那件事应该当面跟", "你说清楚比较好"] },
  { kind: "other", lines: ["好"] },
  { kind: "me", lines: ["那就这么定了"] },
];

/** 示例截图的标准答案。 */
export const SAMPLE_EXPECTED: readonly SampleMessage[] = ROWS.flatMap((row) =>
  row.kind === "time" ? [] : [{ side: row.kind, text: row.lines.join("") }],
);

const WIDTH = 1080;
const HEIGHT = 2400;
const FONT = '"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", "Noto Sans SC", system-ui, sans-serif';

export function drawSampleScreenshot(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const g = canvas.getContext("2d", { willReadFrequently: true });
  if (!g) throw new Error("浏览器不支持图片处理");
  g.textBaseline = "top";
  g.fillStyle = "#ededed";
  g.fillRect(0, 0, WIDTH, HEIGHT);

  // 状态栏和标题栏。
  g.fillStyle = "#000";
  g.font = `34px ${FONT}`;
  g.fillText("9:41", 60, 30);
  g.fillText("5G  87%", 860, 30);
  g.font = `bold 48px ${FONT}`;
  g.fillText("<", 40, 130);
  g.fillText("小林", (WIDTH - g.measureText("小林").width) / 2, 130);

  let y = 290;
  for (const row of ROWS) {
    if (row.kind === "time") {
      g.font = `32px ${FONT}`;
      g.fillStyle = "#888";
      g.fillText(row.text, (WIDTH - g.measureText(row.text).width) / 2, y);
      y += 90;
      continue;
    }
    g.font = `44px ${FONT}`;
    const mine = row.kind === "me";
    const textWidth = Math.max(...row.lines.map((line) => g.measureText(line).width));
    const bubbleWidth = textWidth + 50;
    const bubbleHeight = 60 * row.lines.length + 40;
    const avatarX = mine ? WIDTH - 40 - 110 : 40;
    const bubbleX = mine ? avatarX - 24 - bubbleWidth : avatarX + 110 + 24;
    g.fillStyle = mine ? "#4682b4" : "#ff7f50";
    g.fillRect(avatarX, y, 110, 110);
    g.fillStyle = mine ? "#95ec69" : "#fff";
    g.fillRect(bubbleX, y, bubbleWidth, bubbleHeight);
    g.fillStyle = "#000";
    row.lines.forEach((line, index) => g.fillText(line, bubbleX + 25, y + 24 + 60 * index));
    y += bubbleHeight + 50;
  }

  // 底部输入区。
  g.fillStyle = "#f5f5f5";
  g.fillRect(0, 2190, WIDTH, 210);
  g.fillStyle = "#fff";
  g.fillRect(150, 2215, 700, 90);
  g.fillStyle = "#000";
  g.font = `34px ${FONT}`;
  g.fillText("发送", 930, 2240);
  return canvas;
}
