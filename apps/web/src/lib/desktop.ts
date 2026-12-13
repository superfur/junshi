/**
 * 桌面端注入的能力（任务卡 T15）。只有在桌面端（apps/desktop 的 preload）里运行时才存在；
 * 浏览器里为 undefined，界面照常只提供粘贴、上传截图和复制。
 */
import type { Side } from "@junshi/engine";

/** 截取聊天窗口的结果。识别出来的只是草稿，必须进核对页。 */
export type DesktopCaptureResult =
  | { status: "ok"; messages: Array<{ side: Side | null; text: string }>; windowName: string }
  | { status: "cancelled" }
  /** 截取不了（macOS 没有屏幕录制权限、Windows 没装中文识别语言包等）；message 已说明怎么办。 */
  | { status: "denied"; message: string }
  | { status: "empty" };

/** 填入的结果。不论哪种，都不会替用户发送。 */
export type DesktopFillResult =
  | { status: "filled"; app: string }
  /** 没能填入，已复制到剪贴板，message 说明原因和怎么办。 */
  | { status: "copied"; message: string };

export interface DesktopBridge {
  version: 1;
  /** 让用户选聊天窗口、框选消息区域，在本机识别。 */
  captureChat(): Promise<DesktopCaptureResult>;
  /** 把文字填进最近一次截取的聊天窗口的输入框（模拟一次粘贴：macOS 是 ⌘V，Windows 是 Ctrl+V），不发送。 */
  fillReply(text: string): Promise<DesktopFillResult>;
  /** 由系统加密保存的密钥（macOS 用钥匙串，Windows 用 DPAPI）。 */
  secrets: {
    get(name: string): Promise<string>;
    /** 传空字符串表示删除。 */
    set(name: string, value: string): Promise<void>;
    clear(): Promise<void>;
  };
  /** 全局快捷键请求截取时回调；返回取消订阅的函数。 */
  onCaptureRequest(callback: () => void): () => void;
}

declare global {
  // eslint-disable-next-line no-var
  var junshiDesktop: DesktopBridge | undefined;
}

export const desktop: DesktopBridge | undefined =
  globalThis.junshiDesktop?.version === 1 ? globalThis.junshiDesktop : undefined;

/** 桌面端“截取聊天窗口”全局快捷键的写法，按系统区分，只用于界面提示。 */
export const captureShortcutLabel: string =
  typeof navigator !== "undefined" && /Mac/i.test(navigator.platform || navigator.userAgent) ? "⌘⇧K" : "Ctrl+Shift+K";
