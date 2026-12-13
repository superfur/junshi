/**
 * 真机调试用的诊断信息：运行环境、每次本机识别的耗时、页面报错。
 * 只记数字和报错原文，不记任何图片、识别出的文字或聊天内容；只放在页面内存里，刷新就没了。
 * 在地址里加 ?diag 才启用（例如 https://192.168.1.2:4173/?diag），平时不出现。
 */
import { ocrThreadCount } from "@junshi/capture";

export const diagnosticsEnabled: boolean =
  typeof location !== "undefined" && new URLSearchParams(location.search).has("diag");

/** 一次本机识别的记录。 */
export interface OcrRun {
  /** 送去识别的图片尺寸（像素）。 */
  width: number;
  height: number;
  /** 从开始到出结果的总耗时，含等模型加载的时间（毫秒）。 */
  totalMs: number;
  /** 找文字位置、认字各花了多久；量不到时为 null。 */
  detectMs: number | null;
  recognizeMs: number | null;
  /** 认出的文字行数、整理成的消息条数。 */
  lines: number;
  messages: number;
}

const MAX_KEPT = 20;
const runs: OcrRun[] = [];
const errors: string[] = [];
const listeners = new Set<() => void>();
let version = 0;

function changed(): void {
  version++;
  for (const listener of listeners) listener();
}

export function subscribeDiagnostics(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 每次有新记录就变，给界面判断要不要重画。 */
export function diagnosticsVersion(): number {
  return version;
}

export function ocrRuns(): readonly OcrRun[] {
  return runs;
}

export function pageErrors(): readonly string[] {
  return errors;
}

export function recordOcrRun(run: OcrRun): void {
  if (!diagnosticsEnabled) return;
  runs.push(run);
  if (runs.length > MAX_KEPT) runs.shift();
  changed();
}

export function recordError(error: unknown): void {
  if (!diagnosticsEnabled) return;
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  errors.push(text.slice(0, 300));
  if (errors.length > MAX_KEPT) errors.shift();
  changed();
}

/** 取走识别模块记在性能时间线上的两段耗时（见 packages/capture 的 local-ocr.ts）。 */
export function takeOcrPhases(): { detectMs: number | null; recognizeMs: number | null } {
  const last = (name: string) => {
    const entries = performance.getEntriesByName(name, "measure");
    const duration = entries.at(-1)?.duration;
    performance.clearMeasures(name);
    return typeof duration === "number" ? Math.round(duration) : null;
  };
  return { detectMs: last("junshi-ocr-detect"), recognizeMs: last("junshi-ocr-recognize") };
}

/** 开始收集页面里没人接住的报错。只在启用诊断时调用一次。 */
export function watchPageErrors(): void {
  window.addEventListener("error", (event) => recordError(event.error ?? event.message));
  window.addEventListener("unhandledrejection", (event) => recordError(event.reason));
}

async function ocrCacheState(): Promise<string> {
  if (!("caches" in globalThis)) return "浏览器不支持";
  try {
    // 缓存名和 public/sw.js 里的 OCR_CACHE 一致。
    if (!(await caches.has("junshi-ocr-v1"))) return "还没有";
    const keys = await (await caches.open("junshi-ocr-v1")).keys();
    return `已缓存 ${keys.length} 个文件`;
  } catch {
    return "读不到";
  }
}

/** 运行环境一览：每项是“名称、值”。 */
export async function environmentReport(): Promise<Array<[string, string]>> {
  const nav = navigator as Navigator & { deviceMemory?: number };
  const memory = (performance as Performance & { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } }).memory;
  const isolated = globalThis.crossOriginIsolated === true;
  const mb = (bytes: number) => `${Math.round(bytes / 1048576)} MB`;
  return [
    ["安全来源（HTTPS）", globalThis.isSecureContext ? "是" : "否"],
    ["跨源隔离", isolated ? "是" : "否（识别只能单线程）"],
    ["处理器核数", String(nav.hardwareConcurrency ?? "未知")],
    ["识别用的线程数", String(ocrThreadCount(isolated, nav.hardwareConcurrency))],
    ["设备内存", nav.deviceMemory ? `约 ${nav.deviceMemory} GB` : "浏览器不提供"],
    ["页面已用内存", memory ? `${mb(memory.usedJSHeapSize)} / 上限 ${mb(memory.jsHeapSizeLimit)}` : "浏览器不提供"],
    ["屏幕", `${screen.width}×${screen.height}，像素比 ${devicePixelRatio}`],
    ["从主屏幕打开", matchMedia("(display-mode: standalone)").matches ? "是" : "否"],
    ["离线缓存服务", "serviceWorker" in navigator ? (navigator.serviceWorker.controller ? "已接管页面" : "没有接管") : "浏览器不支持"],
    ["识别模型缓存", await ocrCacheState()],
    ["浏览器", nav.userAgent],
  ];
}

/** 整理成一段可以复制给开发者的文字。里面没有聊天内容。 */
export function formatReport(environment: ReadonlyArray<[string, string]>, sample: string): string {
  const lines = ["军师诊断信息", ...environment.map(([name, value]) => `${name}：${value}`)];
  if (sample) lines.push(`示例截图：${sample}`);
  lines.push(`识别记录（${runs.length} 次）：`);
  runs.forEach((run, index) => lines.push(`  ${index + 1}. ${describeRun(run)}`));
  if (errors.length > 0) lines.push("页面报错：", ...errors.map((text) => `  ${text}`));
  return lines.join("\n");
}

export function describeRun(run: OcrRun): string {
  const phases =
    run.detectMs !== null && run.recognizeMs !== null ? `（找位置 ${run.detectMs}，认字 ${run.recognizeMs}）` : "";
  return `${run.width}×${run.height}，共 ${run.totalMs} 毫秒${phases}，${run.lines} 行 → ${run.messages} 条`;
}
