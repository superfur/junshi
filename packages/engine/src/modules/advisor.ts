// 任务卡 T09（docs/TASKS.md）。本文件由该任务的实现者负责；签名是契约，不要改。
import type { Advisor, KnowledgeRouter } from "../contracts/modules.ts";
import type { ModelGateway } from "../contracts/ports.ts";
import type { SkillBundle } from "../contracts/skill.ts";
import { NotImplementedError } from "../errors.ts";

export function createAdvisor(_deps: { gateway: ModelGateway; skill: SkillBundle; router: KnowledgeRouter }): Advisor {
  throw new NotImplementedError("T09");
}
