// 任务卡 T06（docs/TASKS.md）。本文件由该任务的实现者负责；签名是契约，不要改。
import type { Drafter } from "../contracts/modules.ts";
import type { ModelGateway } from "../contracts/ports.ts";
import type { SkillBundle } from "../contracts/skill.ts";
import { NotImplementedError } from "../errors.ts";

export function createDrafter(_deps: { gateway: ModelGateway; skill: SkillBundle }): Drafter {
  throw new NotImplementedError("T06");
}
