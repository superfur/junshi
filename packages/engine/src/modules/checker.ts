// 任务卡 T07（docs/TASKS.md）。本文件由该任务的实现者负责；签名是契约，不要改。
import type { Checker } from "../contracts/modules.ts";
import type { ModelGateway } from "../contracts/ports.ts";
import { NotImplementedError } from "../errors.ts";

export function createChecker(_deps: { gateway: ModelGateway }): Checker {
  throw new NotImplementedError("T07");
}
