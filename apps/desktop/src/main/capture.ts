/**
 * 截取聊天窗口：检查屏幕录制权限（只有 macOS 需要）→ 选窗口的小窗（选窗口、框选消息区域）→ 本机识别 → 整理成草稿。
 * 识别有两条路：Windows 在小窗里跑打包的识别模型，失败时退回系统自带识别；macOS 直接用系统的 Vision。
 * 只截用户选中的那个窗口；截图只在内存里，识别完即丢，不落盘、不出本机。
 */
import { BrowserWindow, desktopCapturer, dialog, ipcMain, session, shell, systemPreferences, type DesktopCapturerSource } from "electron";
import { join } from "node:path";
import type { DesktopCaptureResult } from "../../../web/src/lib/desktop.ts";
import { layoutChat, parseOcrLines, type OcrLine } from "@junshi/capture";
import { tidyOcrLines } from "../ocr-text.ts";
import { runNative, windowIdFromSourceId } from "./native.ts";
import { captureSupported, NO_OCR_LANGUAGE_MESSAGE } from "./platform.ts";
import type { FillTarget } from "./fill.ts";

export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 选窗口小窗交回来的结果：小窗里用模型认好的文字行，或者一张待识别的 PNG。 */
type PickerResult =
  | { status: "cancelled" }
  | { status: "ok"; sourceId: string; name: string; crop: CropRect | null; lines: OcrLine[] }
  | { status: "ok"; sourceId: string; name: string; crop: CropRect | null; png: Uint8Array };

export interface CaptureEnv {
  parent: BrowserWindow;
  distDir: string;
  /** 选窗口小窗的地址（app:// 协议，由主进程提供文件）。 */
  pickerUrl: string;
  /** 是否让小窗用打包的识别模型；false 时用系统识别。 */
  localOcr: boolean;
  helperPath: string;
  /** 截取成功后记下目标窗口，供“填入”使用。 */
  setTarget(target: FillTarget): void;
}

const SCREEN_SETTINGS = "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture";

/** 每个窗口上次框选的区域，只在内存里（窗口标题里可能有联系人名字，不落盘）。 */
const lastCrops = new Map<string, CropRect>();
let explainedScreen = false;
let busy = false;

async function ensureScreenPermission(parent: BrowserWindow): Promise<DesktopCaptureResult | null> {
  const status = systemPreferences.getMediaAccessStatus("screen");
  if (status === "granted") return null;
  if (status === "denied" || status === "restricted") {
    const { response } = await dialog.showMessageBox(parent, {
      type: "info",
      message: "需要“屏幕录制”权限",
      detail:
        "军师只用它截取你选中的聊天窗口，在本机识别文字；截图不保存、不上传。\n\n请在“系统设置 → 隐私与安全性 → 屏幕与系统录音”里打开军师，然后重新打开军师。",
      buttons: ["打开系统设置", "取消"],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0) void shell.openExternal(SCREEN_SETTINGS);
    return { status: "denied", message: "还没有“屏幕录制”权限。授权后需要重新打开军师。" };
  }
  if (!explainedScreen) {
    const { response } = await dialog.showMessageBox(parent, {
      type: "info",
      message: "接下来系统会请求“屏幕录制”权限",
      detail: "军师只用它截取你选中的聊天窗口，在本机识别文字；截图不保存、不上传，也不会在后台自动截图。",
      buttons: ["继续", "取消"],
      defaultId: 0,
      cancelId: 1,
    });
    if (response !== 0) return { status: "cancelled" };
    explainedScreen = true;
  }
  return null;
}

function ownSourceIds(): Set<string> {
  return new Set(BrowserWindow.getAllWindows().map((win) => win.getMediaSourceId()));
}

/** 打开选窗口小窗，等用户选完。 */
function runPicker(env: CaptureEnv, sources: DesktopCapturerSource[]): Promise<PickerResult> {
  return new Promise((resolve) => {
    const picker = new BrowserWindow({
      parent: env.parent,
      width: 860,
      height: 640,
      minWidth: 600,
      minHeight: 460,
      title: "选择聊天窗口",
      alwaysOnTop: true,
      show: false,
      autoHideMenuBar: true,
      webPreferences: {
        preload: join(env.distDir, "picker-preload.cjs"),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
      },
    });
    picker.setAlwaysOnTop(true, "floating");

    let chosen: DesktopCapturerSource | undefined;
    let settled = false;
    const finish = (result: PickerResult) => {
      if (settled) return;
      settled = true;
      ipcMain.removeHandler("picker:init");
      ipcMain.removeHandler("picker:choose");
      ipcMain.removeHandler("picker:local-ocr");
      ipcMain.removeAllListeners("picker:result");
      session.defaultSession.setDisplayMediaRequestHandler(null);
      if (!picker.isDestroyed()) picker.destroy();
      resolve(result);
    };

    // 小窗里调用 getDisplayMedia 时，直接给出用户刚选中的窗口，不弹系统的选择器。
    session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
      if (chosen && request.frame?.top === picker.webContents.mainFrame) callback({ video: chosen });
      else callback({});
    });

    ipcMain.handle("picker:init", (event) => {
      if (event.sender !== picker.webContents) return [];
      return sources.map((source) => ({
        id: source.id,
        name: source.name,
        thumbnail: source.thumbnail.toDataURL(),
        crop: lastCrops.get(source.name) ?? null,
      }));
    });
    ipcMain.handle("picker:choose", (event, sourceId: unknown) => {
      if (event.sender !== picker.webContents) return false;
      chosen = sources.find((source) => source.id === sourceId);
      return chosen !== undefined;
    });
    ipcMain.handle("picker:local-ocr", (event) => event.sender === picker.webContents && env.localOcr);
    ipcMain.on("picker:result", (event, raw: unknown) => {
      if (event.sender !== picker.webContents) return;
      const result = raw as { status?: string; sourceId?: string; png?: unknown; lines?: unknown; crop?: CropRect | null };
      const source = sources.find((s) => s.id === result.sourceId);
      if (result.status !== "ok" || !source) {
        finish({ status: "cancelled" });
        return;
      }
      const base = { status: "ok" as const, sourceId: source.id, name: source.name, crop: result.crop ?? null };
      // 渲染进程交来的东西先校验；文字行只在让它用模型时才接受。
      const lines = env.localOcr ? parseOcrLines(result.lines) : undefined;
      if (lines) finish({ ...base, lines });
      else if (result.png instanceof Uint8Array) finish({ ...base, png: result.png });
      else finish({ status: "cancelled" });
    });
    picker.on("closed", () => finish({ status: "cancelled" }));
    picker.once("ready-to-show", () => picker.show());
    void picker.loadURL(env.pickerUrl);
  });
}

export async function captureChat(env: CaptureEnv): Promise<DesktopCaptureResult> {
  if (!captureSupported(process.platform)) throw new Error("截取聊天窗口目前只支持 macOS 和 Windows");
  if (busy) return { status: "cancelled" };
  busy = true;
  try {
    const blocked = await ensureScreenPermission(env.parent);
    if (blocked) return blocked;

    const own = ownSourceIds();
    const sources = (
      await desktopCapturer.getSources({ types: ["window"], thumbnailSize: { width: 480, height: 320 } })
    ).filter((source) => !own.has(source.id) && source.name.trim() && !source.thumbnail.isEmpty());

    if (systemPreferences.getMediaAccessStatus("screen") !== "granted") {
      return { status: "denied", message: "还没有“屏幕录制”权限。授权后需要重新打开军师。" };
    }
    if (sources.length === 0) return { status: "denied", message: "没找到可以截取的窗口。先打开聊天窗口再试。" };

    const picked = await runPicker(env, sources);
    if (picked.status !== "ok") return { status: "cancelled" };
    if (picked.crop) lastCrops.set(picked.name, picked.crop);

    let lines: OcrLine[];
    if ("lines" in picked) {
      // 小窗里已经用打包的模型认好了。
      lines = picked.lines;
    } else {
      const ocr = await runNative(env.helperPath, ["ocr"], picked.png);
      if (!ocr.ok && ocr.reason === "no_language") return { status: "denied", message: NO_OCR_LANGUAGE_MESSAGE };
      if (!ocr.ok) throw new Error(ocr.message ?? "文字识别失败");
      const raw = Array.isArray(ocr.lines) ? (ocr.lines as OcrLine[]) : [];
      // Windows 自带识别的结果要先去掉汉字间的空格、接上同一行的碎片；macOS 的 Vision 不需要。
      lines =
        process.platform === "win32" && typeof ocr.width === "number" && typeof ocr.height === "number"
          ? tidyOcrLines(raw, { width: ocr.width, height: ocr.height })
          : raw;
    }
    const messages = layoutChat(lines);
    if (messages.length === 0) return { status: "empty" };

    const windowId = windowIdFromSourceId(picked.sourceId);
    if (windowId !== undefined) env.setTarget({ windowId, name: picked.name });
    return { status: "ok", messages, windowName: picked.name };
  } finally {
    busy = false;
  }
}
