import { defineConfig } from "vite";
import basicSsl from "@vitejs/plugin-basic-ssl";
import react from "@vitejs/plugin-react";

// skill.bundle.json 由 predev / prebuild 里的 `bun run build:skill` 先生成，界面直接 import。
// 跨源隔离：有了这两个响应头，本机识别模型才能用多线程（快两三倍）。正式部署时静态托管也要配上同样的头；
// 没配也能用，只是识别慢一些。模型接口的请求本来就是带 CORS 的跨域请求，不受影响。
const isolation = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};

// `--mode phone`（见 package.json 的 phone 脚本）：给手机实测用，局域网里用自签名证书开 HTTPS。
// 手机浏览器只在 HTTPS 下才允许多线程、复制到剪贴板这些能力；自签名证书会弹一次警告，点继续即可。
export default defineConfig(({ mode }) => ({
  plugins: [react(), ...(mode === "phone" ? [basicSsl()] : [])],
  server: { port: 5173, headers: isolation },
  preview: { headers: isolation },
  // 主包含技能包和 Anthropic SDK，约 1 MB（gzip 约 320 KB），属预期。
  build: { target: "es2022", sourcemap: false, chunkSizeWarningLimit: 1200 },
}));
