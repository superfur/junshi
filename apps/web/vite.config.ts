import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// skill.bundle.json 由 predev / prebuild 里的 `bun run build:skill` 先生成，界面直接 import。
export default defineConfig({
  plugins: [react()],
  server: { port: 5173 },
  // 主包含技能包和 Anthropic SDK，约 1 MB（gzip 约 320 KB），属预期。
  build: { target: "es2022", sourcemap: false, chunkSizeWarningLimit: 1200 },
});
