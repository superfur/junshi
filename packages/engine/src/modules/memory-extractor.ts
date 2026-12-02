// 任务卡 T08（docs/TASKS.md）。本文件由该任务的实现者负责；签名是契约，不要改。
import type { MemoryExtractor } from "../contracts/modules.ts";
import type { Clock, ModelGateway } from "../contracts/ports.ts";
import { NotImplementedError } from "../errors.ts";

export function createMemoryExtractor(_deps: { gateway: ModelGateway; clock: Clock }): MemoryExtractor {
  throw new NotImplementedError("T08");
}
