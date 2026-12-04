/** 选窗口小窗的 preload：只暴露三个调用。 */
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("pickerApi", {
  init: () => ipcRenderer.invoke("picker:init"),
  choose: (sourceId: string) => ipcRenderer.invoke("picker:choose", sourceId),
  finish: (result: unknown) => ipcRenderer.send("picker:result", result),
});
