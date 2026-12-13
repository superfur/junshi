import { describe, expect, test } from "bun:test";
import { captureSupported, helperFileName, usesLocalOcrModel } from "./platform.ts";

describe("platform", () => {
  test("辅助程序文件名", () => {
    expect(helperFileName("darwin")).toBe("junshi-native");
    expect(helperFileName("win32")).toBe("junshi-native.exe");
  });
  test("只有 macOS 和 Windows 能截取", () => {
    expect(captureSupported("darwin")).toBe(true);
    expect(captureSupported("win32")).toBe(true);
    expect(captureSupported("linux")).toBe(false);
  });
  test("只有 Windows 改用打包的识别模型", () => {
    expect(usesLocalOcrModel("win32")).toBe(true);
    expect(usesLocalOcrModel("darwin")).toBe(false);
  });
});
