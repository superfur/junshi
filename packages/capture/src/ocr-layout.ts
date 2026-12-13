/**
 * 把本机文字识别得到的文字行整理成聊天消息草稿（纯函数，各端共用）。
 *
 * 只是猜测：靠右算“我”，靠左算“对方”；居中的时间、系统提示丢掉；同一气泡里折行的多行合并；
 * 识别引擎给得出气泡底色时，位置分不清的宽气泡按底色归到我方或对方。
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
  /** 这行文字所在气泡的底色；识别引擎给得出才有（本机识别模型给，系统自带识别不给）。 */
  bg?: Rgb;
}

/** 红、绿、蓝，各 0–255。 */
export type Rgb = readonly [number, number, number];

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

const EN_DAY = "(?:today|yesterday|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|saturday|sunday)";
const EN_MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?";
const EN_TIME = "\\d{1,2}:\\d{2}\\s*(?:am|pm)?";

/** 左右居中出现、应当丢掉的时间分隔和系统提示。微信、小红书、抖音私信和几款交友软件里常见的写法。 */
const SYSTEM_PATTERNS: readonly RegExp[] = [
  /^(昨天|前天|今天|星期[一二三四五六日天]|周[一二三四五六日天]|上午|下午|晚上|凌晨|中午)?\s*\d{1,2}:\d{2}$/,
  /^(昨天|前天|今天|星期[一二三四五六日天]|周[一二三四五六日天])\s*(上午|下午|晚上|凌晨|中午)\s*\d{1,2}:\d{2}$/,
  /^\d{4}年\d{1,2}月\d{1,2}日.*\d{1,2}:\d{2}$/,
  /^\d{1,2}月\d{1,2}日.*\d{1,2}:\d{2}$/,
  /^(昨天|前天|星期[一二三四五六日天])$/,
  // 英文界面的时间分隔：Today 9:41 PM、Yesterday、Mon 10:15 AM、Dec 5, 9:41 PM、12/5/26。
  new RegExp(`^(?:${EN_DAY},?\\s*)?${EN_TIME}$`, "i"),
  new RegExp(`^${EN_DAY}$`, "i"),
  new RegExp(`^(?:${EN_DAY},?\\s*)?${EN_MONTH}\\s*\\d{1,2}(?:,?\\s*\\d{4})?(?:,?\\s*(?:at\\s*)?${EN_TIME})?$`, "i"),
  new RegExp(`^\\d{1,2}/\\d{1,2}/\\d{2,4}(?:,?\\s*${EN_TIME})?$`, "i"),
  /撤回了一条消息/,
  /以下为新消息/,
  /加入了群聊|移出了群聊|修改群名为/,
  /拍了拍/,
  /^你已添加了.*现在可以开始聊天了/,
  // 交友软件和私信里的配对、关注提示。
  /^you matched with\b/i,
  /配对成功|匹配成功|已配对|已匹配/,
  /互相关注.*聊天|成为好友.*聊天|开始聊天吧$/,
  // 平台的防骗、安全提醒。
  /请勿轻信|谨防(受骗|诈骗|上当)|注意(资金|财产|交易)安全/,
];

function isSystemText(text: string): boolean {
  return SYSTEM_PATTERNS.some((pattern) => pattern.test(text));
}

/**
 * 我方消息下面的送达、已读状态。整行只有这几个字，并且满足下面任意一条才丢掉：
 * 字明显比消息小；或者靠右、底色不是我方气泡的颜色（见 assignSidesByColor）。
 * 两条都不满足的，当作对方或自己真的发了这几个字，保留。
 */
const STATUS_PATTERN = /^(已读|未读|已送达|送达|已发送|发送中|sent|delivered|read|seen)(\s*\d{1,2}:\d{2})?$/i;
/** 状态小字的行高不到消息文字的这么多。识别给的框会比字略高，小字和正常字的框高差距比字号差距小，所以放得比较宽。 */
export const STATUS_HEIGHT_RATIO = 0.92;

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((x, y) => x - y);
  return sorted[Math.floor(sorted.length / 2)]!;
}

/** 左右留白差不多。系统提示可能比“居中的短行”宽得多（比如一整行的防骗提醒），所以这里不限宽度。 */
function isSymmetric(line: OcrLine): boolean {
  return Math.abs(line.x - (1 - (line.x + line.w))) < CENTER_TOLERANCE;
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

/** 颜色相差不超过这么多（RGB 空间里的距离）算同一种气泡底色。我方和对方的气泡底色相差远大于它。 */
export const BG_DISTANCE = 48;
/** 单行且不超过这么宽的气泡，光看左右位置就能定是谁说的，用来给两种底色“定性”。 */
export const RELIABLE_MAX_WIDTH = 0.45;

function colorDistance(a: Rgb, b: Rgb): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function meanColor(colors: readonly Rgb[]): Rgb | undefined {
  if (colors.length === 0) return undefined;
  const sum = [0, 0, 0];
  for (const color of colors) for (let i = 0; i < 3; i++) sum[i]! += color[i]!;
  return [sum[0]! / colors.length, sum[1]! / colors.length, sum[2]! / colors.length];
}

interface Block {
  /** 按第一行的左右位置猜的说话人。 */
  side: LaidOutMessage["side"];
  text: string;
  x: number;
  bottom: number;
  /** 最后一行的高和宽，用来判断下一行是否同一气泡。 */
  lineH: number;
  lineW: number;
  /** 行数和最宽一行的宽度，用来判断“光看位置靠不靠得住”。 */
  lines: number;
  maxW: number;
  bg: Rgb | undefined;
  /** 整条只有“已读”“Sent”这类字：可能是我方消息下面的状态，也可能真是一条消息，等认出气泡底色再定。 */
  statusLike: boolean;
}

/**
 * 用气泡底色修正靠位置猜不准的说话人。
 * 手机上气泡很宽：写满一行或折成几行的消息，左右留白差不多，看位置分不出是谁说的；
 * 折行消息的最后一行很短，又总是靠气泡左边，更容易猜反。
 * 做法：先用“单行的短气泡”（位置可靠）认出我方和对方各用什么底色，再让位置不可靠的气泡按底色归队。
 */
function assignSidesByColor(blocks: Block[]): Block[] {
  const reliable = (block: Block) => block.side !== null && block.lines === 1 && block.maxW < RELIABLE_MAX_WIDTH;
  // 像状态的行不参与“定性”：它多半不在气泡里，底色是页面的颜色，会把我方的底色带偏。
  const colorsOf = (side: "me" | "other") =>
    blocks.filter((block) => reliable(block) && !block.statusLike && block.side === side && block.bg).map((block) => block.bg!);
  const me = meanColor(colorsOf("me"));
  const other = meanColor(colorsOf("other"));
  // 靠右、像状态、底色又不是我方气泡的颜色：是消息下面的送达或已读状态，丢掉。
  if (me) {
    blocks = blocks.filter(
      (block) => !(block.statusLike && block.side === "me" && block.bg && colorDistance(block.bg, me) >= BG_DISTANCE),
    );
  }
  // 两种底色太接近（或一种都没认出）就没法用颜色区分，保持按位置猜的结果。
  if (!me && !other) return blocks;
  if (me && other && colorDistance(me, other) < BG_DISTANCE) return blocks;

  for (const block of blocks) {
    if (block.side === null || !block.bg || reliable(block)) continue;
    if (me && other) {
      block.side = colorDistance(block.bg, me) <= colorDistance(block.bg, other) ? "me" : "other";
    } else if (me) {
      block.side = colorDistance(block.bg, me) < BG_DISTANCE ? "me" : "other";
    } else if (other) {
      block.side = colorDistance(block.bg, other) < BG_DISTANCE ? "other" : "me";
    }
  }
  return blocks;
}

export function layoutChat(lines: readonly OcrLine[]): LaidOutMessage[] {
  const cleaned = lines
    .map((line) => ({ ...line, text: line.text.trim() }))
    .filter((line) => line.text.length > 0 && line.w > 0 && line.h > 0)
    .sort((a, b) => a.y - b.y || a.x - b.x);

  // 消息文字的典型行高：状态小字、时间分隔比它小，不会把中位数带偏。
  const typicalHeight = median(cleaned.map((line) => line.h));

  const blocks: Block[] = [];
  for (const line of cleaned) {
    const side = sideOf(line);
    if (isSymmetric(line) && isSystemText(line.text)) continue;
    if (STATUS_PATTERN.test(line.text) && line.h < STATUS_HEIGHT_RATIO * typicalHeight) continue;

    const previous = blocks.at(-1);
    const gap = previous ? line.y - previous.bottom : Number.POSITIVE_INFINITY;
    const stacked =
      previous !== undefined &&
      side !== null &&
      previous.side !== null &&
      gap < LINE_GAP_RATIO * Math.max(previous.lineH, line.h) &&
      Math.abs(previous.x - line.x) < ALIGN_TOLERANCE;
    // 有底色时看底色是否相同（折行消息各行按位置猜出的说话人可能不一样）；没有底色时要求猜出的说话人相同。
    const sameBubble =
      stacked &&
      (previous.bg && line.bg ? colorDistance(previous.bg, line.bg) < BG_DISTANCE : previous.side === side);

    if (previous && sameBubble) {
      previous.text = joinLines({ text: previous.text, w: previous.lineW }, line);
      previous.bottom = line.y + line.h;
      previous.lineH = line.h;
      previous.lineW = line.w;
      previous.lines += 1;
      previous.maxW = Math.max(previous.maxW, line.w);
      previous.statusLike = false;
      continue;
    }
    blocks.push({
      side,
      text: line.text,
      x: line.x,
      bottom: line.y + line.h,
      lineH: line.h,
      lineW: line.w,
      lines: 1,
      maxW: line.w,
      bg: line.bg,
      statusLike: STATUS_PATTERN.test(line.text),
    });
  }

  return assignSidesByColor(blocks).map(({ side, text }) => ({ side, text }));
}
