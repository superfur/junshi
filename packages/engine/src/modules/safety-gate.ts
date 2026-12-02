// 任务卡 T03（docs/TASKS.md）。本文件由该任务的实现者负责；签名是契约，不要改。
import type { SafetyGate } from "../contracts/modules.ts";
import { NotImplementedError } from "../errors.ts";

export function createSafetyGate(): SafetyGate {
  throw new NotImplementedError("T03");
}
