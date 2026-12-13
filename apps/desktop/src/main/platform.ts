/** 按平台不同的东西集中放在这里（纯函数，可测试）。平台名用 Node 的 process.platform。 */

/** 原生辅助程序的文件名：macOS 是 Swift 编译的，Windows 是 C# 编译的。 */
export function helperFileName(platform: string): string {
  return platform === "win32" ? "junshi-native.exe" : "junshi-native";
}

/** 这个平台能不能截取聊天窗口并在本机识别。 */
export function captureSupported(platform: string): boolean {
  return platform === "darwin" || platform === "win32";
}

/**
 * 这个平台是否改用随应用打包的识别模型（PP-OCR）。
 * Windows 自带的识别在微信上只有七到八成准确率，所以换成模型；macOS 的 Vision 够准，继续用系统的。
 */
export function usesLocalOcrModel(platform: string): boolean {
  return platform === "win32";
}

/** 系统没装中文识别语言包时给用户的说明（只有 Windows 会遇到）。 */
export const NO_OCR_LANGUAGE_MESSAGE =
  "这台电脑没有安装简体中文的文字识别。请在“设置 → 时间和语言 → 语言和区域”里给“中文(简体，中国)”添加“光学字符识别”，装好后再试；也可以先改用粘贴文字或上传截图。";
