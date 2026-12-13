/**
 * 选窗口小窗：第一步选窗口，第二步取一帧画面、框选消息区域，把结果交回主进程。
 * 用打包的识别模型时（Windows）就在这里识别，交回文字行；否则交回裁好的 PNG，由主进程调系统识别。
 * 画面只在这个窗口的内存里，交回后小窗即关闭。
 */
import type { OcrLine } from "@junshi/capture";
import { localOcr } from "@junshi/capture/local-ocr";
import { clampRect, normalizedRect, type Rect } from "./rect.ts";

interface SourceInfo {
  id: string;
  name: string;
  thumbnail: string;
  crop: Rect | null;
}

interface PickerApi {
  init(): Promise<SourceInfo[]>;
  choose(sourceId: string): Promise<boolean>;
  finish(result: unknown): void;
  localOcr(): Promise<boolean>;
}

const api = (globalThis as unknown as { pickerApi: PickerApi }).pickerApi;

function $<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

const stepPick = $<HTMLElement>("step-pick");
const stepCrop = $<HTMLElement>("step-crop");
const list = $<HTMLUListElement>("sources");
const canvas = $<HTMLCanvasElement>("shot");
const box = $<HTMLDivElement>("box");
const status = $<HTMLParagraphElement>("status");
const regionButton = $<HTMLButtonElement>("region");
const wholeButton = $<HTMLButtonElement>("whole");

/** 是否在这里用打包的模型识别；主进程说了算。 */
let useModel = false;
/** 模型文件由构建脚本拷在小窗自己的 ocr/ 目录里。 */
const model = localOcr(new URL("ocr/", location.href));
let current: SourceInfo | null = null;
/** 归一化（0–1）的框选区域。 */
let crop: Rect | null = null;

function cancel() {
  api.finish({ status: "cancelled" });
}

$<HTMLButtonElement>("cancel-1").addEventListener("click", cancel);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") cancel();
});

/** 用 getDisplayMedia 取选中窗口的一帧（主进程已指定窗口），画到 canvas 上。 */
async function grabFrame(): Promise<void> {
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
  try {
    const video = document.createElement("video");
    video.muted = true;
    video.srcObject = stream;
    await video.play();
    // 等真正有画面。
    await new Promise<void>((resolve) => {
      if (video.videoWidth > 0) resolve();
      else video.addEventListener("loadeddata", () => resolve(), { once: true });
    });
    // 多等一小会儿让首帧画完；不用 requestAnimationFrame，窗口不可见时它不会触发。
    await new Promise((resolve) => setTimeout(resolve, 80));
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d")!.drawImage(video, 0, 0);
    video.srcObject = null;
  } finally {
    for (const track of stream.getTracks()) track.stop();
  }
}

function showBox() {
  if (!crop) {
    box.hidden = true;
    regionButton.disabled = true;
    return;
  }
  const stage = canvas.parentElement!.getBoundingClientRect();
  const shown = canvas.getBoundingClientRect();
  box.hidden = false;
  box.style.left = `${shown.left - stage.left + crop.x * shown.width}px`;
  box.style.top = `${shown.top - stage.top + crop.y * shown.height}px`;
  box.style.width = `${crop.w * shown.width}px`;
  box.style.height = `${crop.h * shown.height}px`;
  regionButton.disabled = false;
}

window.addEventListener("resize", showBox);

function pointOf(event: PointerEvent): { x: number; y: number } {
  const shown = canvas.getBoundingClientRect();
  return {
    x: Math.min(1, Math.max(0, (event.clientX - shown.left) / shown.width)),
    y: Math.min(1, Math.max(0, (event.clientY - shown.top) / shown.height)),
  };
}

let dragStart: { x: number; y: number } | null = null;
canvas.addEventListener("pointerdown", (event) => {
  dragStart = pointOf(event);
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener("pointermove", (event) => {
  if (!dragStart) return;
  crop = normalizedRect(dragStart, pointOf(event));
  showBox();
});
canvas.addEventListener("pointerup", (event) => {
  if (!dragStart) return;
  const rect = normalizedRect(dragStart, pointOf(event));
  dragStart = null;
  // 太小的框当作误点，清掉。
  crop = rect.w > 0.03 && rect.h > 0.03 ? rect : null;
  showBox();
});

async function submit(useCrop: boolean) {
  if (!current) return;
  const area = useCrop && crop ? clampRect(crop) : { x: 0, y: 0, w: 1, h: 1 };
  const sx = Math.round(area.x * canvas.width);
  const sy = Math.round(area.y * canvas.height);
  const sw = Math.max(1, Math.round(area.w * canvas.width));
  const sh = Math.max(1, Math.round(area.h * canvas.height));
  const out = document.createElement("canvas");
  out.width = sw;
  out.height = sh;
  // 本机识别模型要反复读像素，先声明一下，免得每次都从显存取。
  out.getContext("2d", { willReadFrequently: true })!.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
  regionButton.disabled = true;
  wholeButton.disabled = true;
  status.textContent = "识别中…";
  if (useModel) {
    let lines: OcrLine[] | undefined;
    try {
      lines = await model.recognize(out);
    } catch {
      // 模型加载或识别失败：下面照旧交回图片，由主进程改用系统识别。
      lines = undefined;
    }
    if (lines) {
      api.finish({ status: "ok", sourceId: current.id, lines, crop: useCrop ? crop : null });
      return;
    }
  }
  const blob = await new Promise<Blob | null>((resolve) => out.toBlob(resolve, "image/png"));
  if (!blob) {
    status.textContent = "画面处理失败，再试一次。";
    wholeButton.disabled = false;
    showBox();
    return;
  }
  const png = new Uint8Array(await blob.arrayBuffer());
  api.finish({ status: "ok", sourceId: current.id, png, crop: useCrop ? crop : null });
}

regionButton.addEventListener("click", () => void submit(true));
wholeButton.addEventListener("click", () => void submit(false));
$<HTMLButtonElement>("back").addEventListener("click", () => {
  current = null;
  crop = null;
  stepCrop.hidden = true;
  stepPick.hidden = false;
});

async function choose(source: SourceInfo) {
  current = source;
  crop = source.crop;
  stepPick.hidden = true;
  stepCrop.hidden = false;
  status.textContent = "正在取窗口画面…";
  wholeButton.disabled = true;
  regionButton.disabled = true;
  try {
    if (!(await api.choose(source.id))) throw new Error("窗口已经不在了");
    await grabFrame();
    status.textContent = "";
    wholeButton.disabled = false;
    requestAnimationFrame(showBox);
  } catch (error) {
    status.textContent = `取不到这个窗口的画面：${error instanceof Error ? error.message : String(error)}。换一个窗口试试。`;
  }
}

async function start() {
  useModel = await api.localOcr().catch(() => false);
  // 用户选窗口、框选的时候先把模型加载好。
  if (useModel) model.warmUp();
  const sources = await api.init();
  for (const source of sources) {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    const img = document.createElement("img");
    img.src = source.thumbnail;
    img.alt = "";
    const label = document.createElement("span");
    label.textContent = source.name;
    button.append(img, label);
    button.addEventListener("click", () => void choose(source));
    item.append(button);
    list.append(item);
  }
}

void start();
