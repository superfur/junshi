/** 调用原生辅助程序（macOS 是 native/junshi-native.swift，Windows 是 native/junshi-native.cs）。每次调用一个短命进程，输出一行 JSON。 */
import { spawn } from "node:child_process";

export interface NativeResult {
  ok: boolean;
  reason?: string;
  message?: string;
  [key: string]: unknown;
}

export class NativeHelperError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NativeHelperError";
  }
}

/** 取输出里最后一行能解析的 JSON。 */
export function parseNativeOutput(stdout: string): NativeResult | undefined {
  const lines = stdout.split("\n").map((line) => line.trim()).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      const parsed: unknown = JSON.parse(lines[i]!);
      if (parsed && typeof parsed === "object" && typeof (parsed as NativeResult).ok === "boolean") {
        return parsed as NativeResult;
      }
    } catch {
      // 继续往前找。
    }
  }
  return undefined;
}

export function runNative(helperPath: string, args: string[], input?: Uint8Array, timeoutMs = 30_000): Promise<NativeResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(helperPath, args, { stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new NativeHelperError("原生辅助程序没有响应"));
    }, timeoutMs);
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(new NativeHelperError(`启动原生辅助程序失败：${error.message}`));
    });
    child.on("close", () => {
      clearTimeout(timer);
      const result = parseNativeOutput(stdout);
      if (result) resolve(result);
      // stderr 只含辅助程序自己的报错，不含聊天内容。
      else reject(new NativeHelperError(`原生辅助程序输出异常${stderr ? `：${stderr.slice(0, 200)}` : ""}`));
    });
    child.stdin.end(input ? Buffer.from(input) : undefined);
  });
}

/** desktopCapturer 的窗口 id 形如 "window:12345:0"，中间是系统的窗口编号（Windows 上就是窗口句柄）。 */
export function windowIdFromSourceId(sourceId: string): number | undefined {
  const match = /^window:(\d+):/.exec(sourceId);
  if (!match) return undefined;
  const id = Number(match[1]);
  return Number.isSafeInteger(id) && id > 0 ? id : undefined;
}
