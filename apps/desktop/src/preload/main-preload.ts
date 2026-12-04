/** 主窗口的 preload：把桌面能力以 window.junshiDesktop 交给界面（类型见 apps/web/src/lib/desktop.ts）。 */
import { contextBridge, ipcRenderer } from "electron";
import type { DesktopBridge } from "../../../web/src/lib/desktop.ts";

const bridge: DesktopBridge = {
  version: 1,
  captureChat: () => ipcRenderer.invoke("desktop:capture"),
  fillReply: (text) => ipcRenderer.invoke("desktop:fill", text),
  secrets: {
    get: (name) => ipcRenderer.invoke("desktop:secrets:get", name),
    set: (name, value) => ipcRenderer.invoke("desktop:secrets:set", name, value),
    clear: () => ipcRenderer.invoke("desktop:secrets:clear"),
  },
  onCaptureRequest: (callback) => {
    const listener = () => callback();
    ipcRenderer.on("desktop:capture-request", listener);
    return () => ipcRenderer.off("desktop:capture-request", listener);
  },
};

contextBridge.exposeInMainWorld("junshiDesktop", bridge);
