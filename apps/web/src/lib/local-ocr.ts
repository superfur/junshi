/**
 * 本机截图识别：在这台设备的浏览器里跑识别模型（@junshi/capture），截图不上传。
 * 识别出的文字按气泡的左右位置猜说话人，只是草稿，必须经核对页确认。
 */
import { layoutChat, trimPhoneChrome } from "@junshi/capture";
import { recordOcrRun, takeOcrPhases } from "./diagnostics.ts";
import { draftId, type DraftMessage } from "./parse.ts";

/** 模型文件由 predev / prebuild 拷到 public/ocr/。 */
const ASSET_BASE = new URL(`${import.meta.env.BASE_URL}ocr/`, location.origin);

/** 手机整屏截图一般不超过这个尺寸；更大的图缩到这么大，免得识别太慢。 */
const MAX_EDGE = 2600;

/** 识别模型和 onnxruntime 有几百 KB，用到时才加载，不进首屏。 */
async function model() {
  const { localOcr } = await import("@junshi/capture/local-ocr");
  return localOcr(ASSET_BASE);
}

/** 用户选好图就先加载模型，点“识别”时少等一会儿。 */
export function warmUpLocalOcr(): void {
  void model()
    .then((ocr) => ocr.warmUp())
    .catch(() => undefined);
}

async function fileToCanvas(file: File): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("浏览器不支持图片处理");
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas;
}

/** 识别一张画布上的聊天截图。诊断面板的示例截图也走这里。 */
export async function recognizeCanvasLocally(canvas: HTMLCanvasElement): Promise<DraftMessage[]> {
  const started = performance.now();
  const ocr = await model();
  const size = { width: canvas.width, height: canvas.height };
  const lines = trimPhoneChrome(await ocr.recognize(canvas), size);
  const messages = layoutChat(lines).map((message) => ({ id: draftId(), side: message.side, text: message.text }));
  // 只记尺寸、耗时和条数，不记内容；没开诊断时什么都不留。
  recordOcrRun({
    ...size,
    totalMs: Math.round(performance.now() - started),
    ...takeOcrPhases(),
    lines: lines.length,
    messages: messages.length,
  });
  return messages;
}

/** 按顺序识别几张截图，接成一份草稿。 */
export async function recognizeScreenshotsLocally(files: readonly File[]): Promise<DraftMessage[]> {
  const messages: DraftMessage[] = [];
  for (const file of files) messages.push(...(await recognizeCanvasLocally(await fileToCanvas(file))));
  return messages;
}
