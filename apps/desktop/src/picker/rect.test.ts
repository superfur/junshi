import { expect, test } from "bun:test";
import { clampRect, normalizedRect } from "./rect.ts";

test("normalizedRect 不管拖动方向", () => {
  const rect = normalizedRect({ x: 0.8, y: 0.9 }, { x: 0.2, y: 0.1 });
  expect(rect.x).toBe(0.2);
  expect(rect.y).toBe(0.1);
  expect(rect.w).toBeCloseTo(0.6);
  expect(rect.h).toBeCloseTo(0.8);
});

test("clampRect 收进画面内", () => {
  expect(clampRect({ x: -0.1, y: 0.5, w: 0.5, h: 0.8 })).toEqual({ x: 0, y: 0.5, w: 0.5, h: 0.5 });
  expect(clampRect({ x: 1.2, y: 0, w: 0.3, h: 0.3 })).toEqual({ x: 1, y: 0, w: 0, h: 0.3 });
});
