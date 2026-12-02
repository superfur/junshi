// 任务卡 T04（docs/TASKS.md）。本文件由该任务的实现者负责；签名是契约，不要改。
import type { KnowledgeRouter } from "../contracts/modules.ts";
import type { KnowledgeSource, ModelGateway } from "../contracts/ports.ts";
import { NotImplementedError } from "../errors.ts";

export function createKnowledgeRouter(_deps: { knowledge: KnowledgeSource; gateway?: ModelGateway }): KnowledgeRouter {
  throw new NotImplementedError("T04");
}
