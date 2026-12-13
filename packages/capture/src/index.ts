/**
 * 各端共用的截图采集（纯函数部分）。
 * 真正跑识别模型的 local-ocr.ts 依赖浏览器环境和 onnxruntime，单独从 "@junshi/capture/local-ocr" 引入，
 * 这样主进程和测试引用这里时不会把它带进来。
 */
export * from "./ocr-layout.ts";
export * from "./ocr-boxes.ts";
export * from "./screenshot.ts";
export * from "./threads.ts";
