/**
 * 端口：引擎向外部要的能力。引擎本身不得直接使用 fetch、localStorage、fs、
 * Date.now 等环境 API，一律通过这里的接口注入，这样同一份代码能跑在
 * 浏览器、Electron、Node 和手机内嵌的 JS 引擎里。
 */

// ---------- 模型网关 ----------

export interface ModelImage {
  mediaType: "image/png" | "image/jpeg" | "image/webp";
  /** base64，不带 data: 前缀。 */
  data: string;
}

export interface ModelTurn {
  role: "user" | "assistant";
  text: string;
  images?: ModelImage[];
}

/** 这次调用的用途。网关据此选模型和推理强度，调用方不直接写模型名。 */
export type ModelPurpose = "judge" | "draft" | "check" | "route" | "advise" | "vision" | "memory";

export interface ModelRequest {
  purpose: ModelPurpose;
  system: string;
  turns: ModelTurn[];
  /**
   * 需要结构化输出时给 JSON Schema。网关负责让模型按它返回，
   * 并把解析结果放进 ModelResponse.json；解析失败抛 ModelError("bad_output")。
   */
  jsonSchema?: Record<string, unknown>;
  signal?: AbortSignal;
  /**
   * 可选的流式回调：网关支持流式时，每收到一段输出就用“到目前为止的全部文字”调用一次
   * （累计值，不是增量）。不支持的网关可以不调用；最终返回值与不传时完全一样。
   */
  onText?: (textSoFar: string) => void;
}

export interface ModelUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface ModelResponse {
  text: string;
  /** 仅当请求带 jsonSchema 时存在，且已通过 schema 校验。 */
  json?: unknown;
  usage?: ModelUsage;
  /** 实际应答的模型标识，用于诊断。 */
  model: string;
}

export type ModelErrorCode =
  | "auth" // 密钥无效
  | "quota" // 余额或限流
  | "network"
  | "timeout"
  | "refused" // 模型拒答
  | "bad_output" // 输出不是合法的结构
  | "aborted"
  | "unknown";

export class ModelError extends Error {
  constructor(
    public readonly code: ModelErrorCode,
    message: string,
    public readonly retryable: boolean = false,
  ) {
    super(message);
    this.name = "ModelError";
  }
}

export interface ModelGateway {
  complete(request: ModelRequest): Promise<ModelResponse>;
}

// ---------- 存储 ----------

/** 最小键值存储。值是可 JSON 序列化的对象。 */
export interface KeyValueStore {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
  /** 返回以 prefix 开头的全部键。 */
  keys(prefix: string): Promise<string[]>;
}

// ---------- 知识库 ----------

export interface KnowledgeDocMeta {
  /** 稳定 id，如 "knowledge/07" 或 "practical/实战话术编排器"。 */
  id: string;
  title: string;
  /** 一句话说明这篇解决什么问题，供路由使用。 */
  summary: string;
}

export interface KnowledgeSource {
  catalog(): Promise<KnowledgeDocMeta[]>;
  /** id 不存在时抛错，不返回空串。 */
  read(id: string): Promise<string>;
}

// ---------- 其他 ----------

export interface Clock {
  /** 当前时间的 ISO 8601 字符串。 */
  now(): string;
}

/** 诊断事件只记数量、耗时、枚举值，绝不记聊天原文。 */
export interface DiagnosticEvent {
  step: string;
  ms?: number;
  data?: Record<string, string | number | boolean | null>;
}

export interface Diagnostics {
  emit(event: DiagnosticEvent): void;
}
