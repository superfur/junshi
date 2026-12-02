# 来源与许可

本目录是开源 skill「狗头军师」的分支，在本项目内持续迭代。

- 上游仓库：https://github.com/shengjidaguai-china/goutoujunshi （原地址 powerycy/goutoujunshi）
- 取用提交：`6db7354a4002dc7c448a9c87ffdad8132570c9d3`（2026-09-15）
- 许可证：MIT，版权 © 2026 powerycy，全文见同目录 `LICENSE`，分发时必须保留。
- 许可证沿革：上游最初以 PolyForm Noncommercial 发布（2026-07-20），在提交 `8d30c86`（2026-08-17）改为 MIT。本目录取自改为 MIT 之后的提交。
- 取用范围：`SKILL.md`、`references/`、`scripts/`、`agents/`、`LICENSE`、`CHANGELOG.md`。上游的 `documentation/` 和 `assets/` 没有带过来。

## 本分支的规则

- 版本号写在 `VERSION`，每次影响回答行为的改动都要升版本并在 `CHANGELOG.md` 记一条。
- 本目录要保持“单独拿出去就是一个可安装的 skill”：不引用本目录以外的文件。
- 引擎不直接读这里的文件，而是读打包产物（见 docs/TASKS.md 的 T04）。
- 改动内容前先跑评测（T13），避免凭感觉改提示词。
- 上游的安全边界（不协助操控、胁迫、跟踪、冒充；危机先转介）只能加强，不能放宽。
