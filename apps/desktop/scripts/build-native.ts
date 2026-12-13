/**
 * 按平台编译原生辅助程序，输出到 native/build/。
 * - macOS：swiftc 编译 junshi-native.swift（需要 Xcode 命令行工具）。
 * - Windows：系统自带的 csc.exe 编译 junshi-native.cs，不需要另外安装任何东西。
 */
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { helperFileName } from "../src/main/platform.ts";

const root = join(import.meta.dir, "..");
const outDir = join(root, "native", "build");
const out = join(outDir, helperFileName(process.platform));

async function run(command: string[]): Promise<void> {
  const child = Bun.spawn(command, { stdout: "inherit", stderr: "inherit" });
  const code = await child.exited;
  if (code !== 0) {
    console.error(`编译原生辅助程序失败（退出码 ${code}）`);
    process.exit(1);
  }
}

await mkdir(outDir, { recursive: true });

if (process.platform === "darwin") {
  await run(["swiftc", "-O", join(root, "native", "junshi-native.swift"), "-o", out]);
} else if (process.platform === "win32") {
  const windir = process.env.WINDIR ?? process.env.SystemRoot ?? "C:\\Windows";
  const frameworks = ["Framework64", "Framework"].map((name) => join(windir, "Microsoft.NET", name, "v4.0.30319"));
  const framework = frameworks.find((dir) => existsSync(join(dir, "csc.exe")));
  if (!framework) {
    console.error(`找不到系统自带的 C# 编译器：${frameworks.map((dir) => join(dir, "csc.exe")).join("、")}`);
    process.exit(1);
  }
  const metadata = join(windir, "System32", "WinMetadata");
  const references = [
    // System.Runtime.WindowsRuntime 里有 Rect 等类型；不要用它的 AsTask()，那需要 Windows SDK 里的 Windows.winmd。
    ...["System.Runtime.dll", "System.Runtime.WindowsRuntime.dll", "System.Runtime.InteropServices.WindowsRuntime.dll"].map(
      (name) => join(framework, name),
    ),
    ...["Foundation", "Globalization", "Graphics", "Media", "Storage"].map((name) => join(metadata, `Windows.${name}.winmd`)),
  ];
  const missing = references.filter((file) => !existsSync(file));
  if (missing.length > 0) {
    console.error(`缺少系统组件：${missing.join("、")}`);
    process.exit(1);
  }
  await run([
    join(framework, "csc.exe"),
    "/nologo",
    "/optimize",
    "/target:exe",
    // 源文件是不带 BOM 的 UTF-8，不指明的话会按系统代码页读，中文提示会乱码。
    "/codepage:65001",
    `/out:${out}`,
    ...references.map((file) => `/r:${file}`),
    join(root, "native", "junshi-native.cs"),
  ]);
} else {
  console.error(`桌面端目前只支持 macOS 和 Windows，当前平台是 ${process.platform}`);
  process.exit(1);
}

console.log(`已构建 ${out}`);
