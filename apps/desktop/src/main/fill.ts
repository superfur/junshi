/**
 * 填入：把候选写进剪贴板，让原生辅助程序把聊天窗口切到前台并模拟一次粘贴（macOS 是 ⌘V，Windows 是 Ctrl+V）。
 * 只粘贴，不模拟回车、不点发送。任何一步不行就退回“已复制，请自己粘贴”。
 * 依赖注入进来，主流程可以脱离 Electron 测试。
 */
import type { DesktopFillResult } from "../../../web/src/lib/desktop.ts";
import type { NativeResult } from "./native.ts";

export interface FillTarget {
  windowId: number;
  name: string;
}

export interface ClipboardLike {
  /** 记下当前剪贴板，返回恢复函数；记不下来时返回 undefined。 */
  snapshot(): Promise<(() => Promise<void>) | undefined>;
  writeText(text: string): Promise<void>;
  readText(): Promise<string>;
}

export interface FillDeps {
  target: FillTarget | undefined;
  clipboard: ClipboardLike;
  native(args: string[]): Promise<NativeResult>;
  /** 第一次缺辅助功能权限时向用户说明用途，并可打开系统设置。只有 macOS 会用到，Windows 不需要这项权限。 */
  explainAccessibility(): Promise<void>;
  /** 稍后执行（恢复剪贴板用）。 */
  later(fn: () => Promise<void>, ms: number): void;
}

export const RESTORE_CLIPBOARD_MS = 1200;

function copied(message: string): DesktopFillResult {
  return { status: "copied", message };
}

export async function fillReply(text: string, deps: FillDeps): Promise<DesktopFillResult> {
  if (!deps.target) {
    await deps.clipboard.writeText(text);
    return copied("还没截取过聊天窗口，不知道填到哪里。已复制，请切到聊天窗口自己粘贴。");
  }

  const check = await deps.native(["check"]);
  if (!check.ok || check.accessibility !== true) {
    await deps.clipboard.writeText(text);
    await deps.explainAccessibility();
    return copied("没有“辅助功能”权限，已复制，请自己粘贴。授权后再点“填入”就能直接填进输入框。");
  }

  const restore = await deps.clipboard.snapshot();
  await deps.clipboard.writeText(text);
  const result = await deps.native(["paste", "--window", String(deps.target.windowId)]);
  if (!result.ok) {
    // 没粘贴成功：候选留在剪贴板上，让用户自己贴，不恢复。
    const why =
      result.reason === "no_target"
        ? "聊天窗口已经关了"
        : result.reason === "focus"
          ? "没能把聊天窗口切到前台"
          : result.reason === "accessibility"
            ? "没有“辅助功能”权限"
            : result.reason === "blocked"
              ? "系统不允许往这个窗口粘贴（它可能是以管理员身份运行的）"
              : "填入没成功";
    return copied(`${why}，已复制，请自己粘贴。`);
  }

  if (restore) {
    deps.later(async () => {
      // 用户这期间又复制了别的东西，就不动它。
      if ((await deps.clipboard.readText()) === text) await restore();
    }, RESTORE_CLIPBOARD_MS);
  }
  return { status: "filled", app: typeof result.app === "string" ? result.app : deps.target.name };
}
