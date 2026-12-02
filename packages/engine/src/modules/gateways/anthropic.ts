// 任务卡 T01（docs/TASKS.md）。本文件由该任务的实现者负责；签名是契约，不要改。
import type { ModelGateway, ModelPurpose } from "../../contracts/ports.ts";

export interface AnthropicGatewayOptions {
  apiKey: string;
  /** 按用途覆盖模型；不填用任务卡规定的默认值。 */
  models?: Partial<Record<ModelPurpose, string>>;
}
import { NotImplementedError } from "../../errors.ts";

export function createAnthropicGateway(_options: AnthropicGatewayOptions): ModelGateway {
  throw new NotImplementedError("T01");
}
