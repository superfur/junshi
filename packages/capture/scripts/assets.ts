/**
 * 把本机识别模型和 onnxruntime 的 wasm 运行库拷到某一端的静态目录里（约 30 MB），供 src/local-ocr.ts 在运行时取用。
 * 各端的构建脚本调用 copyOcrAssets；也可以直接运行：bun packages/capture/scripts/assets.ts <目标目录>
 * 只在构建时用（Bun / Node 环境），不进任何一端的运行时代码。
 */
import { copyFile, mkdir, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);

/** 来源文件 → 目标文件名。 */
function sources(): Array<[from: string, to: string]> {
  const models = join(dirname(require.resolve("@gutenye/ocr-models/package.json")), "assets");
  const runtime = join(dirname(require.resolve("onnxruntime-web/package.json")), "dist");
  return [
    [join(models, "ch_PP-OCRv4_det_infer.onnx"), "det.onnx"],
    [join(models, "ch_PP-OCRv4_rec_infer.onnx"), "rec.onnx"],
    [join(models, "ppocr_keys_v1.txt"), "dict.txt"],
    [join(runtime, "ort-wasm-simd-threaded.wasm"), "ort-wasm-simd-threaded.wasm"],
    [join(runtime, "ort-wasm-simd-threaded.mjs"), "ort-wasm-simd-threaded.mjs"],
  ];
}

async function sameSize(a: string, b: string): Promise<boolean> {
  try {
    return (await stat(a)).size === (await stat(b)).size;
  } catch {
    return false;
  }
}

/** 拷到 destination；已经在那里且大小相同的跳过。返回目标目录里的文件名。 */
export async function copyOcrAssets(destination: string): Promise<string[]> {
  await mkdir(destination, { recursive: true });
  const names: string[] = [];
  for (const [from, name] of sources()) {
    const to = join(destination, name);
    if (!(await sameSize(from, to))) await copyFile(from, to);
    names.push(name);
  }
  return names;
}

if (import.meta.main) {
  const destination = process.argv[2];
  if (!destination) {
    console.error("用法：bun packages/capture/scripts/assets.ts <目标目录>");
    process.exit(2);
  }
  const names = await copyOcrAssets(destination);
  console.log(`已准备本机识别模型：${destination}（${names.length} 个文件）`);
}
