/**
 * 本机识别模型：PP-OCR（检测 + 识别），用 onnxruntime 的 wasm 版在浏览器环境里运行。
 * 桌面端的选窗口小窗和 Web / PWA 端共用。图片和文字都不离开本机：除了从调用方给的本站地址取模型和 wasm 文件，
 * 不发任何网络请求。模型文件由各端在构建时用 scripts/assets.ts 拷到自己的静态目录里。
 */
import { init } from "esearch-ocr";
import * as ort from "onnxruntime-web/wasm";
import { boxesToLines, mergeRowRects, rectOfBox } from "./ocr-boxes.ts";
import type { OcrLine } from "./ocr-layout.ts";
import { ocrThreadCount } from "./threads.ts";

type Engine = Awaited<ReturnType<typeof init>>;

/** 检测时图片最长边缩到这么大。1280 时手机整屏截图里的聊天文字还有二十多像素高，足够找到。 */
export const DETECT_MAX_EDGE = 1280;
/** 从原图裁一行字时四周多留行高的这么多，免得贴边的笔画被裁掉。 */
const CROP_PADDING = 0.12;

export interface LocalOcr {
  /** 提前加载模型（用户还在选图、框选时就开始）；失败不报错，留到真正识别时再说。 */
  warmUp(): void;
  /** 识别一张画布上的文字，返回带位置的文字行（坐标归一化到 0–1）。 */
  recognize(canvas: HTMLCanvasElement): Promise<OcrLine[]>;
}

const instances = new Map<string, LocalOcr>();

/**
 * assetBase 是放模型文件的目录地址（以 / 结尾），里面要有 det.onnx、rec.onnx、dict.txt 和 onnxruntime 的 wasm。
 * 同一个地址只建一个实例，模型只加载一次。
 */
export function localOcr(assetBase: string | URL): LocalOcr {
  const base = new URL(assetBase).href;
  const existing = instances.get(base);
  if (existing) return existing;

  let engine: Promise<Engine> | undefined;

  async function asset(name: string): Promise<Response> {
    const response = await fetch(new URL(name, base));
    if (!response.ok) throw new Error(`缺少识别模型文件 ${name}`);
    return response;
  }

  async function load(): Promise<Engine> {
    ort.env.wasm.numThreads = ocrThreadCount(globalThis.crossOriginIsolated === true, navigator.hardwareConcurrency);
    ort.env.wasm.wasmPaths = base;
    const [det, rec, dictionary] = await Promise.all([
      asset("det.onnx").then((response) => response.arrayBuffer()),
      asset("rec.onnx").then((response) => response.arrayBuffer()),
      asset("dict.txt").then((response) => response.text()),
    ]);
    return init({
      // esearch-ocr 的类型按 onnxruntime-common 写，wasm 版的接口与它一致。
      ort: ort as unknown as Parameters<typeof init>[0]["ort"],
      det: { input: det },
      rec: { input: rec, decodeDic: dictionary },
    });
  }

  const instance: LocalOcr = {
    warmUp() {
      engine ??= load();
      engine.catch(() => undefined);
    },
    async recognize(canvas) {
      engine ??= load();
      let ready: Engine;
      try {
        ready = await engine;
      } catch (error) {
        // 下次再试，不把一次失败记一辈子。
        engine = undefined;
        throw error;
      }
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("浏览器不支持图片处理");

      // 检测（找出哪里有字）最费时间，且耗时和像素数成正比；手机整屏截图有两百多万像素，字又大，
      // 所以先缩小再检测，识别（认出是什么字）仍然从原图上裁，不损失清晰度。
      const scale = Math.min(1, DETECT_MAX_EDGE / Math.max(canvas.width, canvas.height));
      let detectContext = context;
      let detectWidth = canvas.width;
      let detectHeight = canvas.height;
      if (scale < 1) {
        const small = document.createElement("canvas");
        small.width = detectWidth = Math.max(1, Math.round(canvas.width * scale));
        small.height = detectHeight = Math.max(1, Math.round(canvas.height * scale));
        const smallContext = small.getContext("2d", { willReadFrequently: true });
        if (!smallContext) throw new Error("浏览器不支持图片处理");
        smallContext.imageSmoothingQuality = "high";
        smallContext.drawImage(canvas, 0, 0, small.width, small.height);
        detectContext = smallContext;
      }
      const started = performance.now();
      const detected = await ready.det(detectContext.getImageData(0, 0, detectWidth, detectHeight));
      const detectedAt = performance.now();

      // 同一行被切成几段的，合成一个框再整行识别；框的坐标换回原图。
      const rects = detected.map((item) => {
        const rect = rectOfBox(item.box);
        return { x: rect.x / scale, y: rect.y / scale, w: rect.w / scale, h: rect.h / scale };
      });
      const rows = mergeRowRects(rects).map(({ rect, members }) => {
        const first = detected[members[0]!]!;
        // 没缩小、也没被切开的，沿用检测给的裁图。
        if (scale === 1 && members.length === 1) return first;
        const pad = Math.ceil(rect.h * CROP_PADDING);
        const x = Math.max(0, Math.floor(rect.x - pad));
        const y = Math.max(0, Math.floor(rect.y - pad));
        const right = Math.min(canvas.width, Math.ceil(rect.x + rect.w + pad));
        const bottom = Math.min(canvas.height, Math.ceil(rect.y + rect.h + pad));
        const box: (typeof first)["box"] = [
          [x, y],
          [right, y],
          [right, bottom],
          [x, bottom],
        ];
        return { box, img: context.getImageData(x, y, right - x, bottom - y), style: first.style };
      });
      const result = rows.length > 0 ? await ready.rec(rows) : [];
      // 两段各花了多久，记在浏览器的性能时间线上，方便在真机上量。不含任何图片或文字内容。
      performance.measure("junshi-ocr-detect", { start: started, end: detectedAt });
      performance.measure("junshi-ocr-recognize", { start: detectedAt, end: performance.now() });
      return boxesToLines(result, { width: canvas.width, height: canvas.height });
    },
  };
  instances.set(base, instance);
  return instance;
}
