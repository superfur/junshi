/** 框选区域的计算（纯函数）。坐标归一化到 0–1。 */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 两个角点 → 矩形，不管拖动方向。 */
export function normalizedRect(a: { x: number; y: number }, b: { x: number; y: number }): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}

/** 把记住的旧区域收进画面内（窗口尺寸可能变了）。 */
export function clampRect(rect: Rect): Rect {
  const x = Math.min(1, Math.max(0, rect.x));
  const y = Math.min(1, Math.max(0, rect.y));
  return { x, y, w: Math.max(0, Math.min(1 - x, rect.w)), h: Math.max(0, Math.min(1 - y, rect.h)) };
}
