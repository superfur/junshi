/** 本机识别模型用几个线程（纯函数，诊断面板也用它来显示）。 */

/** 最多用几个线程。再多收益很小，手机上还容易发热。 */
export const MAX_OCR_THREADS = 4;

/**
 * 多线程要求页面跨源隔离（服务器要带 COOP / COEP 两个响应头）；没隔离就只能单线程，慢两三倍但照样能用。
 * cores 是浏览器报的处理器核数，报不出来时当作 1。
 */
export function ocrThreadCount(isolated: boolean, cores: number | undefined): number {
  if (!isolated) return 1;
  const usable = typeof cores === "number" && Number.isFinite(cores) ? Math.floor(cores) : 1;
  return Math.min(MAX_OCR_THREADS, Math.max(1, usable));
}
