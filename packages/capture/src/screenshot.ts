/**
 * 手机整屏截图的处理（纯函数）。
 * 整屏截图比桌面端框选的区域多出状态栏、标题栏和底部的输入区，这些地方的字不是聊天消息。
 * 这里只按位置粗略去掉上下两条；去不干净的由用户在核对页删掉。
 */
import type { OcrLine } from "./ocr-layout.ts";

/** 高宽比达到这个值才当作手机整屏截图处理；桌面端框选的区域、横屏截图不动。 */
export const PHONE_ASPECT_RATIO = 1.6;
/** 顶部这么高的一条是状态栏和标题栏。 */
export const PHONE_TOP_CHROME = 0.105;
/** 底部这么高的一条是输入区和导航条。 */
export const PHONE_BOTTOM_CHROME = 0.1;

export function isPhoneScreenshot(size: { width: number; height: number }): boolean {
  return size.width > 0 && size.height / size.width >= PHONE_ASPECT_RATIO;
}

/** 去掉整行都落在顶部或底部那一条里的文字；不是手机整屏截图时原样返回。 */
export function trimPhoneChrome(lines: readonly OcrLine[], size: { width: number; height: number }): OcrLine[] {
  if (!isPhoneScreenshot(size)) return [...lines];
  return lines.filter((line) => line.y + line.h > PHONE_TOP_CHROME && line.y < 1 - PHONE_BOTTOM_CHROME);
}
