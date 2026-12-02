// 任务卡 T08（docs/TASKS.md）。本文件由该任务的实现者负责；签名是契约，不要改。
import type { ProfileStore } from "../contracts/modules.ts";
import type { Clock, KeyValueStore } from "../contracts/ports.ts";
import { NotImplementedError } from "../errors.ts";

export function createProfileStore(_deps: { store: KeyValueStore; clock: Clock }): ProfileStore {
  throw new NotImplementedError("T08");
}
