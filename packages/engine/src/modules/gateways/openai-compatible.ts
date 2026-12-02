// 任务卡 T02（docs/TASKS.md）。本文件由该任务的实现者负责；签名是契约，不要改。
import type { ModelGateway, ModelPurpose } from "../../contracts/ports.ts";

export interface OpenAiCompatibleGatewayOptions {
  /** 如 https://api.deepseek.com/v1 */
  baseUrl: string;
  apiKey: string;
  /** 默认模型；可按用途覆盖。 */
  model: string;
  models?: Partial<Record<ModelPurpose, string>>;
  /** 注入 fetch，便于测试和在非浏览器环境运行。 */
  fetch?: typeof fetch;
}
import { NotImplementedError } from "../../errors.ts";

export function createOpenAiCompatibleGateway(_options: OpenAiCompatibleGatewayOptions): ModelGateway {
  throw new NotImplementedError("T02");
}
