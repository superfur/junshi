/** 截图识别：识别本身在引擎（createRecognizer），这里只负责浏览器里的读图与压缩。结果只是草稿，必须经核对页确认。 */
import { createRecognizer, type ModelGateway, type ModelImage } from "@junshi/engine";
import { draftId, type DraftMessage } from "./parse.ts";

/** 用引擎的识图模块识别，再转成核对页使用的草稿（带本地 id，说话人可能为空）。 */
export async function recognizeScreenshots(gateway: ModelGateway, images: ModelImage[]): Promise<DraftMessage[]> {
  const messages = await createRecognizer({ gateway }).recognize(images);
  return messages.map((message) => ({ id: draftId(), side: message.side, text: message.text }));
}

const MAX_EDGE = 2000;

/** 读图并统一转成 JPEG（顺便缩小体积、兼容 HEIC 等浏览器能解码的格式）。 */
export async function fileToModelImage(file: File): Promise<ModelImage> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("浏览器不支持图片处理");
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const dataUrl = canvas.toDataURL("image/jpeg", 0.88);
  return { mediaType: "image/jpeg", data: dataUrl.slice(dataUrl.indexOf(",") + 1) };
}
