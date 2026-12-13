import { describe, expect, test } from "bun:test";
import { MAX_OCR_THREADS, ocrThreadCount } from "./threads.ts";

describe("ocrThreadCount", () => {
  test("页面没有跨源隔离时只能单线程", () => {
    expect(ocrThreadCount(false, 8)).toBe(1);
  });
  test("隔离时按核数，但不超过上限", () => {
    expect(ocrThreadCount(true, 2)).toBe(2);
    expect(ocrThreadCount(true, 16)).toBe(MAX_OCR_THREADS);
  });
  test("核数报不出来或不合理时当作 1", () => {
    expect(ocrThreadCount(true, undefined)).toBe(1);
    expect(ocrThreadCount(true, 0)).toBe(1);
    expect(ocrThreadCount(true, Number.NaN)).toBe(1);
  });
});
