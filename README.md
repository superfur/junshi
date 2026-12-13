# junshi

聊天辅助决策工具：读懂对话，给出判断、候选回复和军师建议。一份共享引擎，多端薄壳，用户自带模型密钥；发送永远由用户决定。

- 架构：[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- 任务卡：[docs/TASKS.md](docs/TASKS.md)
- 协作约定：[AGENTS.md](AGENTS.md)
- 军师 skill 的来源与许可：[skill/UPSTREAM.md](skill/UPSTREAM.md)

## 现状

架构主干已就绪：类型契约、端口、快慢两条流水线及其测试。引擎的九个模块和截图识别已全部实现并有测试；Web 端、macOS 与 Windows 桌面端和评测集已就绪。评测已用 OpenAI 兼容网关接真实模型跑过；Claude 网关和 Web 端的真实模型验收、桌面端在微信上的实测尚未完成，手机端尚未开工。进度与下一步见任务卡。

```bash
bun install
bun test
bun run typecheck
bun run dev          # Web 端：http://localhost:5173
bun run desktop      # macOS / Windows 桌面端，见 apps/desktop/README.md
bun evals/run.ts     # 评测（默认离线，--live 用真实模型）
```

使用前在“设置”里填自己的模型服务商和密钥（Claude 或任何 OpenAI 兼容接口）。密钥只存在你自己的设备上。

## 许可

[MIT](LICENSE)。`skill/` 目录源自上游项目，保留其自己的 [MIT 许可](skill/LICENSE)。

## 致谢

- 军师的行为指令与知识库源自 [goutoujunshi](https://github.com/shengjidaguai-china/goutoujunshi)（MIT，© 2026 powerycy）。
- Windows 桌面端和 Web 端的本机文字识别用了 [esearch-ocr](https://github.com/xushengfeng/eSearch-OCR)（Apache-2.0）、[onnxruntime](https://github.com/microsoft/onnxruntime)（MIT）和 [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR) 的 PP-OCRv4 模型（Apache-2.0）。
- 快路“先判断、再起草、再检查”的流程参考了 [jev-chat-jarvis](https://github.com/jev-chat/jev-chat-jarvis)（MIT）的设计，未使用其代码。
