# junshi

聊天辅助决策工具：读懂对话，给出判断、候选回复和军师建议。一份共享引擎，多端薄壳，用户自带模型密钥；发送永远由用户决定。

- 架构：[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- 任务卡：[docs/TASKS.md](docs/TASKS.md)
- 协作约定：[AGENTS.md](AGENTS.md)
- 军师 skill 的来源与许可：[skill/UPSTREAM.md](skill/UPSTREAM.md)

## 现状

架构主干已就绪：类型契约、端口、快慢两条流水线及其测试。引擎的九个模块和截图识别已全部实现并有测试；Web 端（`bun run dev`）和评测集（`bun evals/run.ts`）已就绪。评测已用 OpenAI 兼容网关接真实模型跑过；Claude 网关和 Web 端的真实模型验收尚未完成，桌面端和手机端尚未开工。进度与下一步见任务卡。

```bash
bun install
bun test
bun run typecheck
```

## 致谢

- 军师的行为指令与知识库源自 [goutoujunshi](https://github.com/shengjidaguai-china/goutoujunshi)（MIT，© 2026 powerycy）。
- 快路“先判断、再起草、再检查”的流程参考了 [jev-chat-jarvis](https://github.com/jev-chat/jev-chat-jarvis)（MIT）的设计，未使用其代码。
