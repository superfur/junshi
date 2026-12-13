import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import type { OfflineGateway } from "./dev/offline-gateway.ts";
import { diagnosticsEnabled, watchPageErrors } from "./lib/diagnostics.ts";
import "./styles.css";

// 开发环境专用的离线测试网关：?offline=auth|quota|network|timeout|refused|bad_output|unknown|demo。
// 生产构建里 import.meta.env.DEV 恒为 false，这个分支和 dev/ 目录都不会进产物。
let offline: OfflineGateway | undefined;
if (import.meta.env.DEV) {
  const mode = new URLSearchParams(location.search).get("offline");
  if (mode) {
    const { createOfflineGateway } = await import("./dev/offline-gateway.ts");
    offline = createOfflineGateway(mode);
  }
}

// 真机调试用的诊断面板（地址带 ?diag）：收集没人接住的报错。
if (diagnosticsEnabled) watchPageErrors();

// service worker 只在生产构建注册，避免开发时缓存干扰。
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {
      // 注册失败只是不能离线打开，不影响使用。
    });
  });
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App offline={offline} />
  </StrictMode>,
);
