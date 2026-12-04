/**
 * 把本机文字识别得到的文字行整理成聊天消息草稿（纯函数，不依赖 Electron）。
 *
 * 只是猜测：靠右算“我”，靠左算“对方”；居中的时间、系统提示丢掉；同一气泡里折行的多行合并。
 * 结果一律交给核对页，由用户改说话人和文字后才进入分析。
 */

/** 识别出的一行文字。坐标归一化到 0–1，原点在左上。 */
export interface OcrLine {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  confidence?: number;
}

export interface LaidOutMessage {
  /** null 表示猜不出，由用户在核对页标注。 */
  side: "me" | "other" | null;
  text: string;
}

/** 左右留白相差小于这个比例、且行不太宽，就当作居中。 */
export const CENTER_TOLERANCE = 0.06;
/** 居中行最宽占多少；更宽的是长气泡，不算居中。 */
export const CENTER_MAX_WIDTH = 0.5;
/** 同一气泡里相邻两行的行距上限（相对行高）。 */
export const LINE_GAP_RATIO = 0.9;
/** 同一气泡里相邻两行左边缘最多差多少。 */
export const ALIGN_TOLERANCE = 0.02;

/** 居中出现、应当丢掉的时间分隔和系统提示。 */
const SYSTEM_PATTERNS: readonly RegExp[] = [
  /^(昨天|前天|今天|星期[一二三四五六日天]|周[一二三四五六日天]|上午|下午|晚上|凌晨|中午)?\s*\d{1,2}:\d{2}$/,
  /^\d{4}年\d{1,2}月\d{1,2}日.*\d{1,2}:\d{2}$/,
  /^\d{1,2}月\d{1,2}日.*\d{1,2}:\d{2}$/,
  /^(昨天|前天|星期[一二三四五六日天])$/,
  /撤回了一条消息/,
  /以下为新消息/,
  /加入了群聊|移出了群聊|修改群名为/,
  /拍了拍/,
  /^你已添加了.*现在可以开始聊天了/,
];

function isSystemText(text: string): boolean {
  return SYSTEM_PATTERNS.some((pattern) => pattern.test(text));
}

function isCentered(line: OcrLine): boolean {
  const left = line.x;
  const right = 1 - (line.x + line.w);
  return Math.abs(left - right) < CENTER_TOLERANCE && line.w < CENTER_MAX_WIDTH;
}

function sideOf(line: OcrLine): LaidOutMessage["side"] {
  if (isCentered(line)) return null;
  const left = line.x;
  const right = 1 - (line.x + line.w);
  return right < left ? "me" : "other";
}

const CJK = /[　-〿㐀-鿿＀-￯]/;

/**
 * 拼接同一气泡里的两行：前一行写满（折行）时直接接上，中文之间不加空格；
 * 前一行明显较短（用户主动换行）时用空格隔开。
 */
function joinLines(previous: { text: string; w: number }, next: OcrLine): string {
  const wrapped = previous.w >= next.w * 0.9;
  if (wrapped) {
    const last = previous.text.slice(-1);
    const first = next.text.slice(0, 1);
    return CJK.test(last) || CJK.test(first) ? previous.text + next.text : `${previous.text} ${next.text}`;
  }
  return `${previous.text} ${next.text}`;
}

interface Block {
  side: LaidOutMessage["side"];
  text: string;
  x: number;
  bottom: number;
  /** 最后一行的高和宽，用来判断下一行是否同一气泡。 */
  lineH: number;
  lineW: number;
}

export function layoutChat(lines: readonly OcrLine[]): LaidOutMessage[] {
  const cleaned = lines
    .map((line) => ({ ...line, text: line.text.trim() }))
    .filter((line) => line.text.length > 0 && line.w > 0 && line.h > 0)
    .sort((a, b) => a.y - b.y || a.x - b.x);

  const blocks: Block[] = [];
  for (const line of cleaned) {
    const side = sideOf(line);
    if (side === null && isSystemText(line.text)) continue;

    const previous = blocks.at(-1);
    const gap = previous ? line.y - previous.bottom : Number.POSITIVE_INFINITY;
    const sameBubble =
      previous !== undefined &&
      side !== null &&
      previous.side === side &&
      gap < LINE_GAP_RATIO * Math.max(previous.lineH, line.h) &&
      Math.abs(previous.x - line.x) < ALIGN_TOLERANCE;

    if (sameBubble) {
      previous.text = joinLines({ text: previous.text, w: previous.lineW }, line);
      previous.bottom = line.y + line.h;
      previous.lineH = line.h;
      previous.lineW = line.w;
      continue;
    }
    blocks.push({ side, text: line.text, x: line.x, bottom: line.y + line.h, lineH: line.h, lineW: line.w });
  }

  return blocks.map(({ side, text }) => ({ side, text }));
}
