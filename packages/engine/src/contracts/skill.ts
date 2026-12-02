/**
 * 技能包：军师的行为指令和知识库。来源是仓库根目录的 skill/（见 skill/UPSTREAM.md），
 * 由构建脚本打包成一个 JSON，各端随应用分发。引擎只通过这个接口读取，
 * 不直接读文件，所以 skill/ 可以独立迭代而不改引擎代码。
 */
import type { KnowledgeSource } from "./ports.ts";

export interface SkillBundle {
  /** 技能包版本，取自 skill/VERSION。写进诊断，便于对比不同版本的效果。 */
  version: string;
  /** SKILL.md 去掉 frontmatter 后的正文，作为军师的行为内核。 */
  core: string;
  knowledge: KnowledgeSource;
}

/** 构建脚本产出的 JSON 形状（skill.bundle.json）。 */
export interface SkillBundleJson {
  version: string;
  core: string;
  docs: Array<{ id: string; title: string; summary: string; body: string }>;
}
