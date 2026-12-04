// 军师桌面端的原生辅助程序（T11）。只做两件事，都由主进程按需调用：
//   ocr                    从标准输入读一张 PNG，用 Vision 在本机识别文字，输出 JSON。图片不落盘、不出本机。
//   paste --window <id>    把指定窗口所属的应用切到前台，模拟一次 ⌘V。不模拟回车，不点任何按钮。
//   check                  报告“辅助功能”权限是否已授予。
// 不读取任何应用的界面结构或内容。所有输出都是一行 JSON。
import AppKit
import ApplicationServices
import Foundation
import Vision

func emit(_ object: [String: Any]) {
    let data = (try? JSONSerialization.data(withJSONObject: object, options: [])) ?? Data("{}".utf8)
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write(Data("\n".utf8))
}

func fail(_ reason: String, _ message: String) -> Never {
    emit(["ok": false, "reason": reason, "message": message])
    exit(1)
}

// MARK: - 文字识别

func runOcr() {
    let input = FileHandle.standardInput.readDataToEndOfFile()
    guard !input.isEmpty,
          let source = CGImageSourceCreateWithData(input as CFData, nil),
          let image = CGImageSourceCreateImageAtIndex(source, 0, nil)
    else { fail("bad_input", "读不到图片") }

    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["zh-Hans", "en-US"]
    request.usesLanguageCorrection = true

    let handler = VNImageRequestHandler(cgImage: image, options: [:])
    do {
        try handler.perform([request])
    } catch {
        fail("ocr_failed", "文字识别失败：\(error.localizedDescription)")
    }

    var lines: [[String: Any]] = []
    for observation in request.results ?? [] {
        guard let best = observation.topCandidates(1).first else { continue }
        let box = observation.boundingBox // 归一化坐标，原点在左下
        lines.append([
            "text": best.string,
            "confidence": best.confidence,
            "x": box.minX,
            "y": 1 - box.maxY, // 换成原点在左上
            "w": box.width,
            "h": box.height,
        ])
    }
    emit(["ok": true, "width": image.width, "height": image.height, "lines": lines])
}

// MARK: - 填入

func ownerPid(ofWindow windowId: CGWindowID) -> pid_t? {
    guard let info = CGWindowListCopyWindowInfo([.optionIncludingWindow], windowId) as? [[String: Any]],
          let first = info.first,
          let pid = first[kCGWindowOwnerPID as String] as? pid_t
    else { return nil }
    return pid
}

func postCommandV() {
    let source = CGEventSource(stateID: .combinedSessionState)
    let keyV: CGKeyCode = 9
    let down = CGEvent(keyboardEventSource: source, virtualKey: keyV, keyDown: true)
    let up = CGEvent(keyboardEventSource: source, virtualKey: keyV, keyDown: false)
    down?.flags = .maskCommand
    up?.flags = .maskCommand
    down?.post(tap: .cghidEventTap)
    up?.post(tap: .cghidEventTap)
}

func runPaste(_ args: [String]) {
    guard let index = args.firstIndex(of: "--window"), index + 1 < args.count,
          let windowId = UInt32(args[index + 1])
    else { fail("bad_input", "缺少 --window") }

    guard AXIsProcessTrusted() else { fail("accessibility", "没有辅助功能权限") }
    guard let pid = ownerPid(ofWindow: windowId),
          let app = NSRunningApplication(processIdentifier: pid)
    else { fail("no_target", "聊天窗口已经关闭") }

    func isFront() -> Bool { NSWorkspace.shared.frontmostApplication?.processIdentifier == pid }
    func wait(_ seconds: TimeInterval) -> Bool {
        let deadline = Date().addingTimeInterval(seconds)
        while !isFront() {
            if Date() > deadline { return false }
            RunLoop.current.run(until: Date().addingTimeInterval(0.05))
        }
        return true
    }

    app.activate()
    if !wait(0.5), let url = app.bundleURL {
        // 新系统的“协作式激活”可能忽略后台进程的请求；改由系统像点程序坞图标那样切过去。
        let configuration = NSWorkspace.OpenConfiguration()
        configuration.activates = true
        NSWorkspace.shared.openApplication(at: url, configuration: configuration) { _, _ in }
    }
    // 目标应用没到前台就不粘贴，免得贴进别的应用。
    guard wait(1.5) else { fail("focus", "没能把聊天窗口切到前台") }
    // 给应用一点时间恢复输入焦点。
    RunLoop.current.run(until: Date().addingTimeInterval(0.15))
    postCommandV()
    emit(["ok": true, "app": app.localizedName ?? ""])
}

// MARK: - 入口

let args = Array(CommandLine.arguments.dropFirst())
switch args.first {
case "ocr":
    runOcr()
case "paste":
    runPaste(args)
case "check":
    emit(["ok": true, "accessibility": AXIsProcessTrusted()])
default:
    fail("bad_input", "用法：junshi-native ocr | paste --window <id> | check")
}
