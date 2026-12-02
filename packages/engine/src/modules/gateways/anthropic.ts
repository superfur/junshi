// 任务卡 T01（docs/TASKS.md）。本文件由该任务的实现者负责；签名是契约，不要改。
import Anthropic from "@anthropic-ai/sdk";
import type {
  ModelGateway,
  ModelPurpose,
  ModelRequest,
  ModelResponse,
  ModelTurn,
} from "../../contracts/ports.ts";
import { ModelError } from "../../contracts/ports.ts";

export interface AnthropicGatewayOptions {
  apiKey: string;
  /** 按用途覆盖模型；不填用任务卡规定的默认值。 */
  models?: Partial<Record<ModelPurpose, string>>;
  /**
   * 注入的 SDK 客户端，只用于测试。不填时用 apiKey 新建官方 SDK 客户端。
   * 只要求实现 `beta.messages.create`，方便测试里传一个假的。
   */
  client?: AnthropicClientLike;
}

type BetaCreateParams = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;
type BetaMessage = Anthropic.Beta.Messages.BetaMessage;
type BetaContentBlockParam = Anthropic.Beta.Messages.BetaContentBlockParam;
type BetaMessageParam = Anthropic.Beta.Messages.BetaMessageParam;
type Effort = "low" | "medium";

/** 网关实际用到的 SDK 客户端最小形状。 */
export interface AnthropicClientLike {
  beta: {
    messages: {
      create(params: BetaCreateParams, options?: { signal?: AbortSignal }): PromiseLike<BetaMessage>;
      /** 流式；没有时（例如测试替身）即使请求带 onText 也退回 create。 */
      stream?(params: BetaCreateParams, options?: { signal?: AbortSignal }): BetaStreamLike;
    };
  };
}

/** 网关用到的 SDK 流对象最小形状：text 事件给出增量和当前文字块的累计值。 */
export interface BetaStreamLike {
  on(event: "text", listener: (textDelta: string, textSnapshot: string) => void): unknown;
  finalMessage(): PromiseLike<BetaMessage>;
}

// ---------- 常量：模型与推理强度只出现在这里 ----------

const DEFAULT_MODEL = "claude-opus-5-5";

/** 各用途的推理强度：轻量判断类用 low，需要写作或看图的用 medium。 */
const EFFORT_BY_PURPOSE: Record<ModelPurpose, Effort> = {
  route: "low",
  judge: "low",
  check: "low",
  memory: "low",
  draft: "medium",
  advise: "medium",
  vision: "medium",
};

/** 非流式请求的输出上限。 */
const MAX_TOKENS = 16000;

/** 服务端拒答回退：`fallbacks: "default"` 的标量写法需要 07-01 这一版 beta。 */
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

// ---------- 实现 ----------

export function createAnthropicGateway(options: AnthropicGatewayOptions): ModelGateway {
  // 用户自带密钥、在浏览器里直连 API，必须打开 SDK 的浏览器开关；
  // 密钥只存在用户本机，不经过任何服务器。
  const client: AnthropicClientLike =
    options.client ?? new Anthropic({ apiKey: options.apiKey, dangerouslyAllowBrowser: true });

  const modelFor = (purpose: ModelPurpose): string => options.models?.[purpose] ?? DEFAULT_MODEL;

  return {
    async complete(request: ModelRequest): Promise<ModelResponse> {
      if (request.signal?.aborted) throw new ModelError("aborted", "请求已取消");

      const params: BetaCreateParams = {
        model: modelFor(request.purpose),
        max_tokens: MAX_TOKENS,
        system: request.system,
        messages: request.turns.map(toMessageParam),
        output_config: {
          effort: EFFORT_BY_PURPOSE[request.purpose],
          ...(request.jsonSchema ? { format: { type: "json_schema", schema: request.jsonSchema } } : {}),
        },
        betas: [FALLBACK_BETA],
        fallbacks: "default",
      };

      const requestOptions = request.signal ? { signal: request.signal } : undefined;
      const onText = request.onText;
      let message: BetaMessage;
      try {
        if (onText && client.beta.messages.stream) {
          const stream = client.beta.messages.stream(params, requestOptions);
          stream.on("text", (_delta, snapshot) => {
            try {
              onText(snapshot);
            } catch {
              // 调用方的回调出错不影响请求本身。
            }
          });
          message = await stream.finalMessage();
        } else {
          message = await client.beta.messages.create(params, requestOptions);
        }
      } catch (error) {
        throw toModelError(error, request.signal);
      }

      return toModelResponse(message, request.jsonSchema);
    },
  };
}

function toMessageParam(turn: ModelTurn): BetaMessageParam {
  const images = turn.images ?? [];
  if (images.length > 0 && turn.role !== "user") {
    throw new ModelError("unknown", "只有 user 轮可以带图片");
  }
  if (images.length === 0) return { role: turn.role, content: turn.text };

  // 图片块放在文字块之前。
  const content: BetaContentBlockParam[] = images.map((image) => ({
    type: "image",
    source: { type: "base64", media_type: image.mediaType, data: image.data },
  }));
  content.push({ type: "text", text: turn.text });
  return { role: "user", content };
}

function toModelResponse(message: BetaMessage, jsonSchema: Record<string, unknown> | undefined): ModelResponse {
  // 先看 stop_reason，再读内容。
  switch (message.stop_reason) {
    case "refusal":
      throw new ModelError("refused", "模型拒绝回答这次请求");
    case "max_tokens":
    case "model_context_window_exceeded":
      throw new ModelError("bad_output", `模型输出被截断（stop_reason: ${message.stop_reason}）`);
    default:
      break;
  }

  const text = message.content
    .filter((block): block is Anthropic.Beta.Messages.BetaTextBlock => block.type === "text")
    .map((block) => block.text)
    .join("");
  if (text.length === 0) throw new ModelError("bad_output", "模型没有返回文字内容");

  const response: ModelResponse = {
    text,
    model: message.model,
    usage: { inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens },
  };

  if (jsonSchema) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new ModelError("bad_output", "模型输出不是合法的 JSON");
    }
    const problem = validate(parsed, jsonSchema, "$");
    if (problem) throw new ModelError("bad_output", `模型输出不符合 schema：${problem}`);
    response.json = parsed;
  }
  return response;
}

/** 按 SDK 的类型化异常逐级映射，从具体到一般；不做字符串匹配。 */
function toModelError(error: unknown, signal: AbortSignal | undefined): ModelError {
  if (error instanceof ModelError) return error;
  if (error instanceof Anthropic.APIUserAbortError || signal?.aborted) {
    return new ModelError("aborted", "请求已取消");
  }
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
    return new ModelError("auth", "API 密钥无效或没有权限");
  }
  if (error instanceof Anthropic.RateLimitError) {
    return new ModelError("quota", "请求过于频繁，稍后重试", true);
  }
  if (error instanceof Anthropic.PaymentRequiredError) {
    return new ModelError("quota", "账户余额不足", false);
  }
  // 超时是连接失败的子类，要先判断。
  if (error instanceof Anthropic.APIConnectionTimeoutError) {
    return new ModelError("timeout", "请求超时", true);
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return new ModelError("network", "无法连接到模型服务", true);
  }
  if (error instanceof Anthropic.InternalServerError) {
    return new ModelError("unknown", `模型服务暂时不可用（HTTP ${error.status}）`, true);
  }
  if (error instanceof Anthropic.APIError) {
    return new ModelError("unknown", `模型请求失败（HTTP ${error.status ?? "未知"}）`);
  }
  return new ModelError("unknown", "模型请求失败");
}

// ---------- 最小 JSON Schema 校验 ----------
// 结构化输出本身会约束模型按 schema 生成；这里再做一道兜底校验，覆盖
// type / required / properties / additionalProperties:false / items / enum。

function validate(value: unknown, schema: Record<string, unknown>, path: string): string | undefined {
  if (Array.isArray(schema.enum) && !schema.enum.some((option) => option === value)) {
    return `${path} 不在枚举内`;
  }

  const types = typeof schema.type === "string" ? [schema.type] : Array.isArray(schema.type) ? schema.type : [];
  if (types.length > 0 && !types.some((type) => matchesType(value, type))) {
    return `${path} 的类型应为 ${types.join(" | ")}`;
  }

  if (isPlainObject(value)) {
    const properties = isPlainObject(schema.properties) ? schema.properties : {};
    if (Array.isArray(schema.required)) {
      for (const key of schema.required) {
        if (typeof key === "string" && !(key in value)) return `${path}.${key} 缺失`;
      }
    }
    for (const [key, child] of Object.entries(value)) {
      const childSchema = properties[key];
      if (isPlainObject(childSchema)) {
        const problem = validate(child, childSchema, `${path}.${key}`);
        if (problem) return problem;
      } else if (schema.additionalProperties === false) {
        return `${path}.${key} 是多余字段`;
      }
    }
  }

  if (Array.isArray(value) && isPlainObject(schema.items)) {
    for (const [index, item] of value.entries()) {
      const problem = validate(item, schema.items, `${path}[${index}]`);
      if (problem) return problem;
    }
  }
  return undefined;
}

function matchesType(value: unknown, type: unknown): boolean {
  switch (type) {
    case "object":
      return isPlainObject(value);
    case "array":
      return Array.isArray(value);
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "boolean":
      return typeof value === "boolean";
    case "null":
      return value === null;
    default:
      return true; // 不认识的类型不拦
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
