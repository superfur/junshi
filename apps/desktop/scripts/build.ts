/** 构建桌面端的主进程、两个 preload 和选窗口小窗，输出到 dist/。 */
import { copyFile, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { copyOcrAssets } from "@junshi/capture/assets";
import { usesLocalOcrModel } from "../src/main/platform.ts";

const root = join(import.meta.dir, "..");
const dist = join(root, "dist");

await rm(dist, { recursive: true, force: true });
await mkdir(join(dist, "picker"), { recursive: true });

async function build(options: Parameters<typeof Bun.build>[0]) {
  const result = await Bun.build(options);
  if (!result.success) {
    for (const log of result.logs) console.error(log);
    process.exit(1);
  }
}

// 主进程与 preload：CommonJS，electron 由运行时提供。
await build({
  entrypoints: [
    join(root, "src/main/main.ts"),
    join(root, "src/preload/main-preload.ts"),
    join(root, "src/preload/picker-preload.ts"),
  ],
  outdir: dist,
  target: "node",
  format: "cjs",
  external: ["electron"],
  naming: "[name].cjs",
});

// 选窗口小窗：ES 模块（onnxruntime 的 wasm 版只有模块形式）。小窗经 app:// 协议加载，模块和 fetch 才能用。
await build({
  entrypoints: [join(root, "src/picker/picker.ts")],
  outdir: join(dist, "picker"),
  target: "browser",
  format: "esm",
});
await copyFile(join(root, "src/picker/picker.html"), join(dist, "picker/picker.html"));
await copyFile(join(root, "src/picker/picker.css"), join(dist, "picker/picker.css"));

// 本机识别模型和它的 wasm 运行库：只在用它的平台上打进去（约 30 MB）。
if (usesLocalOcrModel(process.platform)) await copyOcrAssets(join(dist, "picker", "ocr"));

console.log("已构建 apps/desktop/dist");
