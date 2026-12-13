/** 选窗口小窗的 preload：只暴露四个调用。 */
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("pickerApi", {
  init: () => ipcRenderer.invoke("picker:init"),
  choose: (sourceId: string) => ipcRenderer.invoke("picker:choose", sourceId),
  finish: (result: unknown) => ipcRenderer.send("picker:result", result),
  /** 是否在小窗里用打包的识别模型（由主进程按平台决定）。 */
  localOcr: () => ipcRenderer.invoke("picker:local-ocr"),
});
