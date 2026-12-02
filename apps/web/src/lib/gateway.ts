/** 按设置装配模型网关。请求从浏览器直接发往用户配置的服务商。 */
import {
  createAnthropicGateway,
  createOpenAiCompatibleGateway,
  createRoutingGateway,
  type ModelGateway,
  type ModelPurpose,
} from "@junshi/engine";
import { missingVisionConfig, type Provider, type Settings } from "./settings.ts";

const PURPOSES: readonly ModelPurpose[] = ["judge", "draft", "check", "route", "advise", "vision", "memory"];

interface ProviderConfig {
  provider: Provider;
  baseUrl: string;
  apiKey: string;
  /** 所有用途的模型；Claude 可留空用网关默认值。 */
  model: string;
  /** 按用途覆盖。 */
  models?: Partial<Record<ModelPurpose, string>>;
}

function providerGateway(config: ProviderConfig): ModelGateway {
  const model = config.model.trim();
  const models = config.models ?? {};
  if (config.provider === "openai") {
    return createOpenAiCompatibleGateway({
      baseUrl: config.baseUrl.trim(),
      apiKey: config.apiKey.trim(),
      model,
      models,
      // 包一层，避免 fetch 以错误的 this 调用（部分浏览器会报 Illegal invocation）。
      fetch: (input, init) => globalThis.fetch(input, init),
    });
  }
  const all = model ? Object.fromEntries(PURPOSES.map((purpose) => [purpose, model])) : {};
  const merged = { ...all, ...models };
  return createAnthropicGateway({
    apiKey: config.apiKey.trim(),
    // 留空则用网关内置的默认模型。
    ...(Object.keys(merged).length > 0 ? { models: merged } : {}),
  });
}

export function createGateway(settings: Settings, apiKey: string, visionApiKey = ""): ModelGateway {
  const vision = settings.visionModel.trim();
  const main = providerGateway({
    provider: settings.provider,
    baseUrl: settings.baseUrl,
    apiKey,
    model: settings.model,
    // 不单独配识图服务商时，识图模型只是同一家服务商下换个模型。
    ...(!settings.visionSeparate && vision ? { models: { vision } } : {}),
  });
  // 单独配了识图服务商且配置齐全时，vision 走那一家；不齐全时由界面在识图前拦下提示。
  if (!settings.visionSeparate || missingVisionConfig(settings, visionApiKey).length > 0) return main;
  const visionGateway = providerGateway({
    provider: settings.visionProvider,
    baseUrl: settings.visionBaseUrl,
    apiKey: visionApiKey,
    model: vision,
  });
  return createRoutingGateway({ fallback: main, byPurpose: { vision: visionGateway } });
}

/** 测试连接：发一次最小请求。默认测分析用的服务商；purpose 传 "vision" 测识图服务商（只测连通，不测是否支持图片）。 */
export async function testConnection(gateway: ModelGateway, purpose: ModelPurpose = "route"): Promise<string> {
  const response = await gateway.complete({
    purpose,
    system: "这是一次连接测试。只回复 OK。",
    turns: [{ role: "user", text: "ping" }],
  });
  return response.model;
}
