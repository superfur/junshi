// 军师桌面端的 Windows 原生辅助程序（T16）。命令行约定与 macOS 版（junshi-native.swift）相同，都由主进程按需调用：
//   ocr                    从标准输入读一张 PNG，用系统自带的文字识别在本机识别，输出 JSON。图片不落盘、不出本机。
//   paste --window <id>    把指定窗口切到前台，模拟一次 Ctrl+V。不模拟回车，不点任何按钮。
//   check                  报告能否填入（Windows 上不需要额外权限）以及有没有中文识别语言包。
// 不读取任何应用的界面结构或内容。所有输出都是一行 JSON。
//
// 用系统自带的 csc.exe（C# 5）编译，见 scripts/build-native.ts。因此不能用更新的语法，
// 也不能用 AsTask()／await 等 WinRT 的异步结果（那需要 Windows SDK），只能自己轮询。
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using Windows.Foundation;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;
using Windows.Storage.Streams;

static class Program
{
    // MARK: 输出

    static string Quote(string value)
    {
        var sb = new StringBuilder("\"");
        foreach (var c in value)
        {
            if (c == '"') sb.Append("\\\"");
            else if (c == '\\') sb.Append("\\\\");
            else if (c == '\n') sb.Append("\\n");
            else if (c == '\r') sb.Append("\\r");
            else if (c == '\t') sb.Append("\\t");
            else if (c < ' ') sb.Append("\\u").Append(((int)c).ToString("x4"));
            else sb.Append(c);
        }
        return sb.Append('"').ToString();
    }

    static string Number(double value)
    {
        return value.ToString("0.######", CultureInfo.InvariantCulture);
    }

    static void Emit(string json)
    {
        var bytes = Encoding.UTF8.GetBytes(json + "\n");
        using (var stdout = Console.OpenStandardOutput())
        {
            stdout.Write(bytes, 0, bytes.Length);
            stdout.Flush();
        }
    }

    static void Fail(string reason, string message)
    {
        Emit("{\"ok\":false,\"reason\":" + Quote(reason) + ",\"message\":" + Quote(message) + "}");
        Environment.Exit(1);
    }

    // MARK: 文字识别

    /// 等一个 WinRT 异步操作做完。
    static T Wait<T>(IAsyncOperation<T> operation)
    {
        while (operation.Status == AsyncStatus.Started) Thread.Sleep(5);
        if (operation.Status != AsyncStatus.Completed) throw operation.ErrorCode;
        return operation.GetResults();
    }

    static OcrEngine ChineseEngine()
    {
        foreach (var tag in new[] { "zh-Hans-CN", "zh-Hans", "zh-CN" })
        {
            var engine = OcrEngine.TryCreateFromLanguage(new Windows.Globalization.Language(tag));
            if (engine != null) return engine;
        }
        return null;
    }

    /// 文字高度放大到这么多像素再认。实测 14 像素的气泡文字直接认错字很多，放大到 40 像素以上基本能认对。
    const double TARGET_TEXT_HEIGHT = 44;
    const double MAX_SCALE = 4;

    /// 把图片缩放 scale 倍后识别；任何一边都不能超过系统识别的上限。
    static OcrResult Recognize(OcrEngine engine, BitmapDecoder decoder, double scale, out double width, out double height)
    {
        double sourceW = decoder.PixelWidth, sourceH = decoder.PixelHeight;
        scale = Math.Min(scale, OcrEngine.MaxImageDimension / Math.Max(sourceW, sourceH));
        var transform = new BitmapTransform();
        transform.ScaledWidth = (uint)Math.Max(1, Math.Round(sourceW * scale));
        transform.ScaledHeight = (uint)Math.Max(1, Math.Round(sourceH * scale));
        transform.InterpolationMode = scale > 1 ? BitmapInterpolationMode.Cubic : BitmapInterpolationMode.Fant;
        var bitmap = Wait(decoder.GetSoftwareBitmapAsync(
            BitmapPixelFormat.Bgra8,
            BitmapAlphaMode.Premultiplied,
            transform,
            ExifOrientationMode.IgnoreExifOrientation,
            ColorManagementMode.DoNotColorManage));
        width = bitmap.PixelWidth;
        height = bitmap.PixelHeight;
        return Wait(engine.RecognizeAsync(bitmap));
    }

    /// 识别结果里文字高度的中位数（像素）；没认出字时为 0。
    static double MedianTextHeight(OcrResult result)
    {
        var heights = new List<double>();
        foreach (var line in result.Lines)
            foreach (var word in line.Words)
                heights.Add(word.BoundingRect.Height);
        if (heights.Count == 0) return 0;
        heights.Sort();
        return heights[heights.Count / 2];
    }

    static void RunOcr()
    {
        var input = new MemoryStream();
        using (var stdin = Console.OpenStandardInput()) stdin.CopyTo(input);
        if (input.Length == 0) Fail("bad_input", "读不到图片");

        var engine = ChineseEngine();
        if (engine == null) Fail("no_language", "系统没有安装简体中文的文字识别");

        var stream = new InMemoryRandomAccessStream();
        var writer = new DataWriter(stream);
        writer.WriteBytes(input.ToArray());
        Wait(writer.StoreAsync());
        writer.DetachStream();
        stream.Seek(0);

        BitmapDecoder decoder;
        try
        {
            decoder = Wait(BitmapDecoder.CreateAsync(stream));
        }
        catch (Exception)
        {
            Fail("bad_input", "读不到图片");
            return;
        }
        if (decoder.PixelWidth < 1 || decoder.PixelHeight < 1) Fail("bad_input", "读不到图片");

        // 先按原尺寸认一遍，只为量出字有多大；字小就放大后重认一遍。
        double fullW, fullH;
        var result = Recognize(engine, decoder, 1, out fullW, out fullH);
        var textHeight = MedianTextHeight(result);
        if (textHeight > 0)
        {
            var scale = Math.Min(MAX_SCALE, TARGET_TEXT_HEIGHT / textHeight);
            if (scale > 1.15) result = Recognize(engine, decoder, scale, out fullW, out fullH);
        }

        var lines = new List<string>();
        foreach (var line in result.Lines)
        {
            // 一行的位置取其中所有词的外接矩形，归一化到 0–1，原点在左上。
            double left = double.MaxValue, top = double.MaxValue, right = 0, bottom = 0;
            foreach (var word in line.Words)
            {
                var box = word.BoundingRect;
                left = Math.Min(left, box.X);
                top = Math.Min(top, box.Y);
                right = Math.Max(right, box.X + box.Width);
                bottom = Math.Max(bottom, box.Y + box.Height);
            }
            if (right <= left || bottom <= top) continue;
            lines.Add("{\"text\":" + Quote(line.Text) +
                ",\"x\":" + Number(left / fullW) +
                ",\"y\":" + Number(top / fullH) +
                ",\"w\":" + Number((right - left) / fullW) +
                ",\"h\":" + Number((bottom - top) / fullH) + "}");
        }
        Emit("{\"ok\":true,\"width\":" + Number(decoder.PixelWidth) + ",\"height\":" + Number(decoder.PixelHeight) +
            ",\"lines\":[" + string.Join(",", lines) + "]}");
    }

    // MARK: 填入

    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr window, int command);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr window, uint flags);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
    [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint count, INPUT[] inputs, int size);

    [StructLayout(LayoutKind.Sequential)]
    struct MOUSEINPUT { public int dx, dy; public uint mouseData, flags, time; public IntPtr extraInfo; }

    [StructLayout(LayoutKind.Sequential)]
    struct KEYBDINPUT { public ushort vk, scan; public uint flags, time; public IntPtr extraInfo; }

    [StructLayout(LayoutKind.Explicit)]
    struct InputUnion
    {
        [FieldOffset(0)] public MOUSEINPUT mouse; // 只为让结构体大小和系统的一致。
        [FieldOffset(0)] public KEYBDINPUT keyboard;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct INPUT { public uint type; public InputUnion union; }

    const int SW_RESTORE = 9;
    const uint GA_ROOTOWNER = 3;
    const uint INPUT_KEYBOARD = 1;
    const uint KEYEVENTF_KEYUP = 2;
    const ushort VK_CONTROL = 0x11;
    const ushort VK_V = 0x56;

    static INPUT Key(ushort vk, bool up)
    {
        var input = new INPUT();
        input.type = INPUT_KEYBOARD;
        input.union.keyboard.vk = vk;
        input.union.keyboard.flags = up ? KEYEVENTF_KEYUP : 0;
        return input;
    }

    /// 前台窗口是不是目标窗口（或它名下的弹出窗口）。
    static bool IsFront(IntPtr target)
    {
        var front = GetForegroundWindow();
        return front != IntPtr.Zero && (front == target || GetAncestor(front, GA_ROOTOWNER) == target);
    }

    static string AppName(IntPtr window)
    {
        try
        {
            uint pid;
            GetWindowThreadProcessId(window, out pid);
            using (var process = Process.GetProcessById((int)pid))
            {
                try
                {
                    var description = process.MainModule.FileVersionInfo.FileDescription;
                    if (!string.IsNullOrWhiteSpace(description)) return description.Trim();
                }
                catch (Exception) { }
                return process.ProcessName;
            }
        }
        catch (Exception)
        {
            return "";
        }
    }

    static void RunPaste(string[] args)
    {
        var index = Array.IndexOf(args, "--window");
        long id;
        if (index < 0 || index + 1 >= args.Length ||
            !long.TryParse(args[index + 1], NumberStyles.None, CultureInfo.InvariantCulture, out id) || id <= 0)
        {
            Fail("bad_input", "缺少 --window");
            return;
        }
        var window = new IntPtr(id);
        if (!IsWindow(window)) Fail("no_target", "聊天窗口已经关闭");

        if (IsIconic(window)) ShowWindow(window, SW_RESTORE);
        SetForegroundWindow(window);
        // 目标窗口没到前台就不粘贴，免得贴进别的窗口。
        var deadline = DateTime.UtcNow.AddSeconds(1.5);
        while (!IsFront(window))
        {
            if (DateTime.UtcNow > deadline) Fail("focus", "没能把聊天窗口切到前台");
            Thread.Sleep(30);
        }
        // 给窗口一点时间恢复输入焦点。
        Thread.Sleep(150);
        if (!IsFront(window)) Fail("focus", "没能把聊天窗口切到前台");

        // 只有 Ctrl+V 这四个按键事件；这个程序里没有回车键。
        var inputs = new[] { Key(VK_CONTROL, false), Key(VK_V, false), Key(VK_V, true), Key(VK_CONTROL, true) };
        var sent = SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT)));
        if (sent != inputs.Length)
        {
            // 目标窗口以管理员身份运行时，系统不让普通程序给它发按键。
            if (sent > 0)
            {
                var release = new[] { Key(VK_V, true), Key(VK_CONTROL, true) };
                SendInput((uint)release.Length, release, Marshal.SizeOf(typeof(INPUT)));
            }
            Fail("blocked", "系统拒绝了模拟粘贴");
        }
        Emit("{\"ok\":true,\"app\":" + Quote(AppName(window)) + "}");
    }

    // MARK: 入口

    static int Main(string[] args)
    {
        try
        {
            var command = args.Length > 0 ? args[0] : "";
            if (command == "ocr") RunOcr();
            else if (command == "paste") RunPaste(args);
            else if (command == "check") Emit("{\"ok\":true,\"accessibility\":true,\"ocr\":" + (ChineseEngine() != null ? "true" : "false") + "}");
            else Fail("bad_input", "用法：junshi-native ocr | paste --window <id> | check");
            return 0;
        }
        catch (Exception error)
        {
            // 只报异常类型和系统给的说明，不含图片或文字内容。
            Fail("failed", error.GetType().Name + "：" + error.Message);
            return 1;
        }
    }
}
