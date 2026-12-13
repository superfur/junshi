/**
 * 整理 Windows 自带文字识别的输出（纯函数），交给 @junshi/capture 的 layoutChat 之前先过一遍。
 * 它和 macOS 的 Vision 有三处不同：
 * 1. 把每个汉字当成一个词，词与词之间一律插空格（“周 末 有 空 吗”）。
 * 2. 同一行里中英文混排时，常被拆成并排的几段（“好，那我订票”和“OK?”）。
 * 3. 时间里的冒号被认成全角（“21：07”）。
 */
import type { OcrLine } from "@junshi/capture";

/** 汉字、假名、中日韩标点和全角字符。 */
const CJK = "\\u2E80-\\u9FFF\\uF900-\\uFAFF\\uFF00-\\uFFEF";
const SPACE_NEXT_TO_CJK = new RegExp(`(?<=[${CJK}])\\s+|\\s+(?=[${CJK}])`, "g");
const CJK_CHAR = new RegExp(`[${CJK}]`);

/** 并排两段的间隔不超过行高的这么多倍，才算同一行文字。 */
export const FRAGMENT_GAP_RATIO = 1.5;
/** 两段在竖直方向上至少重叠较矮那段的这么多，才算同一行。 */
export const ROW_OVERLAP_RATIO = 0.5;

/**
 * 去掉紧挨着汉字或全角标点的空格；两边都是英文、数字时保留。
 * 数字之间的全角冒号换成半角：时间会被认成“21：07”，换回来才能被当成时间分隔行丢掉。
 */
export function tidyOcrText(text: string): string {
  return text.replace(SPACE_NEXT_TO_CJK, "").replace(/(?<=\d)：(?=\d)/g, ":").trim();
}

function joinFragments(left: string, right: string): string {
  return CJK_CHAR.test(left.slice(-1)) || CJK_CHAR.test(right.slice(0, 1)) ? left + right : `${left} ${right}`;
}

/**
 * 整理文字并把同一行里并排的碎片接起来。
 * size 是图片的宽高（像素），用来把归一化的横向间隔和行高放到同一个尺度上比较。
 */
export function tidyOcrLines(lines: readonly OcrLine[], size: { width: number; height: number }): OcrLine[] {
  const sorted = lines
    .map((line) => ({ ...line, text: tidyOcrText(line.text) }))
    .filter((line) => line.text.length > 0 && line.w > 0 && line.h > 0)
    .sort((a, b) => a.x - b.x);

  const merged: OcrLine[] = [];
  for (const line of sorted) {
    const host = merged.find((candidate) => {
      const overlap = Math.min(candidate.y + candidate.h, line.y + line.h) - Math.max(candidate.y, line.y);
      if (overlap < ROW_OVERLAP_RATIO * Math.min(candidate.h, line.h)) return false;
      const gap = (line.x - (candidate.x + candidate.w)) * size.width;
      const lineHeight = Math.max(candidate.h, line.h) * size.height;
      return gap <= FRAGMENT_GAP_RATIO * lineHeight;
    });
    if (!host) {
      merged.push({ ...line });
      continue;
    }
    const right = Math.max(host.x + host.w, line.x + line.w);
    const bottom = Math.max(host.y + host.h, line.y + line.h);
    host.text = joinFragments(host.text, line.text);
    host.y = Math.min(host.y, line.y);
    host.w = right - host.x;
    host.h = bottom - host.y;
  }
  return merged;
}
