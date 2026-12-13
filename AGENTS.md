# junshi

聊天辅助决策工具：读懂对话，给出判断、候选回复和军师建议。一份共享引擎加一份可迭代的 skill，多端薄壳；用户自带模型密钥，不设服务器。**发送永远由用户决定。**

本文件写给所有在这个仓库里工作的 agent（不限模型或工具）。

## 开工前

1. 读 `docs/ARCHITECTURE.md`（尤其是“不可违反的规则”）。
2. 做任务时读 `docs/TASKS.md` 里对应的那张卡，只做那一张。

## 命令

```bash
bun install          # 安装依赖
bun test             # 运行全部测试
bun run typecheck    # 类型检查
bun run build:skill  # 把 skill/ 打包成 packages/engine/skill.bundle.json（不入库）
bun run check:skill  # 只校验 skill 目录，不写文件
bun run phone        # 构建 Web 端并在局域网用 HTTPS 预览，给手机实测用
```

新增、删除或改名 `skill/references` 下的资料时，必须同步改 `skill/references/catalog.json`，否则构建和测试都会失败。

## 目录

- `packages/engine/src/contracts/`　类型契约与端口，架构的唯一事实来源
- `packages/engine/src/pipeline/`　快路、慢路的编排
- `packages/engine/src/modules/`　各模块实现，一个文件对应一张任务卡
- `packages/engine/src/testing/`　测试替身
- `packages/capture/`　各端共用的截图采集：本机文字识别模型、把识别结果整理成消息草稿
- `skill/`　军师的行为指令与知识库（开源 skill 的分支，见 `skill/UPSTREAM.md`）
- `docs/`　架构与任务卡
- `apps/web/`　Web / PWA 端
- `apps/desktop/`　macOS / Windows 桌面端（Electron + 原生辅助程序：macOS 用 Swift，Windows 用 C#）
- `evals/`　评测集与评测脚本

## 约定

- 全程用简体中文：回复、注释、提交信息、文档。代码标识符、命令、报错原文保持英文。
- 只改任务卡允许的文件。要改 `contracts/` 或 `pipeline/` 时先停下来说明，不要自己改。
- 引擎代码不得直接使用 `fetch`、`localStorage`、`fs`、`Date.now()` 等环境 API，一律走 `contracts/ports.ts` 的端口。
- 模块只按“用途”调用模型，不在模块里写模型名。
- 模型输出不合法就抛 `ModelError("bad_output")`，不用默认文字顶替。
- 每个模块都要有测试，用测试替身，不发真实网络请求。
- 聊天原文不进日志、诊断和测试快照以外的任何持久化位置；密钥不进仓库。
- 测试和评测用例一律自己编写，不使用真实聊天记录。
- 不提交、不推送，除非用户明确要求。

## 不做的事

- 不自动发送消息，不点任何聊天软件的发送按钮。
- 不绕过聊天软件的防护：不伪装无障碍服务、不 hook、不读其数据库。
- 不放宽 `skill/` 里的安全边界（操控、胁迫、跟踪、冒充一律不协助；危机先转介）。
