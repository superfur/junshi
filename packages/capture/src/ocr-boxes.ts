/**
 * 本机识别模型（PP-OCR）的结果与 OcrLine 之间的转换和校验（纯函数）。
 * 模型在选窗口的小窗里运行，结果经 IPC 交给主进程；主进程不信任渲染进程，收到后先校验。
 */
import type { OcrLine, Rgb } from "./ocr-layout.ts";

type Point = readonly [number, number];

/** 模型给出的一行：文字、置信度、四个角的像素坐标（↖ ↗ ↘ ↙）。 */
export interface RecognizedBox {
  text: string;
  mean: number;
  box: readonly [Point, Point, Point, Point];
  /** 模型顺带估出的底色和文字颜色（各是红、绿、蓝）。 */
  style?: { bg?: readonly number[]; text?: readonly number[] };
}

/** 最多接受这么多行、每行这么多字；超出的当作异常数据整体拒收。 */
export const MAX_LINES = 2000;
export const MAX_LINE_LENGTH = 2000;

/** 像素坐标的矩形。 */
export interface PixelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 并排两个检测框的间隔不超过行高的这么多倍，才算同一行文字。 */
export const ROW_GAP_RATIO = 1.5;
/** 两个检测框在竖直方向上至少重叠较矮那个的这么多，才算同一行。 */
export const ROW_OVERLAP_RATIO = 0.5;

/** 四边形的外接矩形。 */
export function rectOfBox(box: RecognizedBox["box"]): PixelRect {
  const xs = box.map((point) => point[0]);
  const ys = box.map((point) => point[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/**
 * 把同一行里并排的检测框合成一个。
 * 检测模型常在逗号、中英文交界处把一行切成几段（段与段还可能重叠），分开识别会丢字或重字；
 * 合并后整行识别才准。左右两个气泡即使在同一行，间隔也远大于一行半高，不会被合并。
 * 返回每组的外接矩形和组内成员在输入里的下标（按从左到右）。
 */
export function mergeRowRects(rects: readonly PixelRect[]): Array<{ rect: PixelRect; members: number[] }> {
  const order = rects.map((_, index) => index).sort((a, b) => rects[a]!.x - rects[b]!.x);
  const groups: Array<{ rect: PixelRect; members: number[] }> = [];
  for (const index of order) {
    const rect = rects[index]!;
    if (!(rect.w > 0) || !(rect.h > 0)) continue;
    const host = groups.find(({ rect: candidate }) => {
      const overlap = Math.min(candidate.y + candidate.h, rect.y + rect.h) - Math.max(candidate.y, rect.y);
      if (overlap < ROW_OVERLAP_RATIO * Math.min(candidate.h, rect.h)) return false;
      return rect.x - (candidate.x + candidate.w) <= ROW_GAP_RATIO * Math.max(candidate.h, rect.h);
    });
    if (!host) {
      groups.push({ rect: { ...rect }, members: [index] });
      continue;
    }
    const right = Math.max(host.rect.x + host.rect.w, rect.x + rect.w);
    const bottom = Math.max(host.rect.y + host.rect.h, rect.y + rect.h);
    host.rect.y = Math.min(host.rect.y, rect.y);
    host.rect.w = right - host.rect.x;
    host.rect.h = bottom - host.rect.y;
    host.members.push(index);
  }
  return groups;
}

/** 把模型给的颜色整理成 0–255 的整数三元组；形状不对就当作没有。 */
export function toRgb(value: unknown): Rgb | undefined {
  if (!Array.isArray(value) || value.length < 3) return undefined;
  const channels = value.slice(0, 3) as unknown[];
  if (!channels.every((channel) => typeof channel === "number" && Number.isFinite(channel))) return undefined;
  const [r, g, b] = (channels as number[]).map((channel) => Math.min(255, Math.max(0, Math.round(channel))));
  return [r!, g!, b!];
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** 把像素坐标的四边形换成归一化（0–1，原点在左上）的外接矩形。 */
export function boxesToLines(items: readonly RecognizedBox[], size: { width: number; height: number }): OcrLine[] {
  if (!(size.width > 0) || !(size.height > 0)) return [];
  const lines: OcrLine[] = [];
  for (const item of items) {
    const text = item.text.trim();
    if (!text) continue;
    const rect = rectOfBox(item.box);
    const left = clamp01(rect.x / size.width);
    const top = clamp01(rect.y / size.height);
    const right = clamp01((rect.x + rect.w) / size.width);
    const bottom = clamp01((rect.y + rect.h) / size.height);
    if (!(right > left) || !(bottom > top)) continue;
    const bg = toRgb(item.style?.bg);
    lines.push({ text, x: left, y: top, w: right - left, h: bottom - top, confidence: item.mean, ...(bg ? { bg } : {}) });
  }
  return lines;
}

function unit(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
}

/** 校验渲染进程交来的识别结果；形状不对就返回 undefined，由调用方改用系统识别。 */
export function parseOcrLines(raw: unknown): OcrLine[] | undefined {
  if (!Array.isArray(raw) || raw.length > MAX_LINES) return undefined;
  const lines: OcrLine[] = [];
  for (const item of raw as unknown[]) {
    if (!item || typeof item !== "object") return undefined;
    const { text, x, y, w, h, confidence, bg: rawBg } = item as Record<string, unknown>;
    const bg = toRgb(rawBg);
    if (typeof text !== "string" || text.length > MAX_LINE_LENGTH) return undefined;
    if (!unit(x) || !unit(y) || !unit(w) || !unit(h)) return undefined;
    lines.push({ text, x, y, w, h, ...(unit(confidence) ? { confidence } : {}), ...(bg ? { bg } : {}) });
  }
  return lines;
}
