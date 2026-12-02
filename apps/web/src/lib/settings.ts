/**
 * 设置的读写。模型配置存在 "settings"；密钥单独存在 "secret:apiKey"，
 * 只在这台设备的浏览器里，不上传到任何地方（浏览器没有系统级安全存储，这是能做到的最好）。
 */
import type { StyleId } from "@junshi/engine";
import type { LocalKeyValueStore } from "./storage.ts";

export type Provider = "anthropic" | "openai";

export interface Settings {
  provider: Provider;
  /** Claude：留空用网关默认模型；OpenAI 兼容：必填。 */
  model: string;
  /**
   * 识图用的模型。不单独配识图服务商时：留空则与 model 相同；
   * 单独配了识图服务商时：是那家服务商的模型（OpenAI 兼容必填）。
   */
  visionModel: string;
  /** 识图是否走另一家服务商（例如分析用 DeepSeek，识图用支持图片的服务商）。 */
  visionSeparate: boolean;
  visionProvider: Provider;
  /** 仅识图服务商为 OpenAI 兼容时需要。 */
  visionBaseUrl: string;
  /** 仅 OpenAI 兼容需要。 */
  baseUrl: string;
  style: StyleId;
}

export const DEFAULT_SETTINGS: Settings = {
  provider: "anthropic",
  model: "",
  visionModel: "",
  visionSeparate: false,
  visionProvider: "openai",
  visionBaseUrl: "",
  baseUrl: "",
  style: "steady",
};

const SETTINGS_KEY = "settings";
const SECRET_KEY = "secret:apiKey";
const VISION_SECRET_KEY = "secret:visionApiKey";

export async function loadSettings(store: LocalKeyValueStore): Promise<Settings> {
  const saved = await store.get<Partial<Settings>>(SETTINGS_KEY);
  return { ...DEFAULT_SETTINGS, ...(saved ?? {}) };
}

export async function saveSettings(store: LocalKeyValueStore, settings: Settings): Promise<void> {
  await store.set(SETTINGS_KEY, settings);
}

export async function loadApiKey(store: LocalKeyValueStore): Promise<string> {
  return (await store.get<string>(SECRET_KEY)) ?? "";
}

export async function saveApiKey(store: LocalKeyValueStore, key: string): Promise<void> {
  if (key) await store.set(SECRET_KEY, key);
  else await store.delete(SECRET_KEY);
}

export async function loadVisionApiKey(store: LocalKeyValueStore): Promise<string> {
  return (await store.get<string>(VISION_SECRET_KEY)) ?? "";
}

export async function saveVisionApiKey(store: LocalKeyValueStore, key: string): Promise<void> {
  if (key) await store.set(VISION_SECRET_KEY, key);
  else await store.delete(VISION_SECRET_KEY);
}

/** 识图服务商缺什么；没有单独配识图服务商时总是空数组。 */
export function missingVisionConfig(settings: Settings, visionApiKey: string): string[] {
  if (!settings.visionSeparate) return [];
  const missing: string[] = [];
  if (!visionApiKey.trim()) missing.push("识图密钥");
  if (settings.visionProvider === "openai") {
    if (!settings.visionBaseUrl.trim()) missing.push("识图服务地址");
    if (!settings.visionModel.trim()) missing.push("识图模型");
  }
  return missing;
}

/** 返回缺什么；空数组表示可以发请求。 */
export function missingConfig(settings: Settings, apiKey: string): string[] {
  const missing: string[] = [];
  if (!apiKey.trim()) missing.push("密钥");
  if (settings.provider === "openai") {
    if (!settings.baseUrl.trim()) missing.push("服务地址");
    if (!settings.model.trim()) missing.push("模型");
  }
  return missing;
}
