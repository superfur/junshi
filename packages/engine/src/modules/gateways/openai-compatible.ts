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
  /**
   * 附加到请求体里的服务商私有参数，例如 DeepSeek 关闭思考：`{ thinking: { type: "disabled" } }`。
   * 不能覆盖 model、messages、stream、stream_options。
   */
  extraBody?: Record<string, unknown>;
  /**
   * 按用途整体替换 extraBody（不合并）。例如全局关思考、只有起草保留默认：
   * `extraBody: { thinking: { type: "disabled" } }, extraBodyByPurpose: { draft: {} }`。
   */
  extraBodyByPurpose?: Partial<Record<ModelPurpose, Record<string, unknown>>>;
}
import { ModelError } from "../../contracts/ports.ts";
import type { ModelRequest, ModelResponse, ModelTurn, ModelUsage } from "../../contracts/ports.ts";

/** Chat Completions 的消息内容片段。 */
type ContentPart = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };

interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string | ContentPart[];
}

/** 附在系统提示末尾的 JSON 输出要求。 */
function jsonInstruction(schema: Record<string, unknown>): string {
  return [
    "",
    "## 输出格式",
    "只输出一个符合下面 JSON Schema 的 JSON 值，不要输出任何解释、前后缀或 Markdown 代码围栏。",
    "```json",
    JSON.stringify(schema, null, 2),
    "```",
  ].join("\n");
}

function toMessage(turn: ModelTurn): ChatMessage {
  const images = turn.images ?? [];
  if (images.length === 0) return { role: turn.role, content: turn.text };
  // 图片按 data URL 形式发送，放在文字之前。
  const parts: ContentPart[] = images.map((image) => ({
    type: "image_url",
    image_url: { url: `data:${image.mediaType};base64,${image.data}` },
  }));
  parts.push({ type: "text", text: turn.text });
  return { role: turn.role, content: parts };
}

/** 去掉模型可能包上的 Markdown 代码围栏。 */
function stripCodeFence(text: string): string {
  const trimmed = text.trim();
  const fenced = /^```[a-zA-Z0-9_-]*[ \t]*\r?\n([\s\S]*?)\r?\n?```$/.exec(trimmed);
  if (fenced) return fenced[1]!.trim();
  // 围栏前后夹了说明文字的情况：取第一个围栏块。
  const inner = /```[a-zA-Z0-9_-]*[ \t]*\r?\n([\s\S]*?)```/.exec(trimmed);
  if (inner) return inner[1]!.trim();
  return trimmed;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 按 schema 的顶层 type 与 required 做最小校验；不合法抛 bad_output，不补默认值。 */
function validateMinimal(value: unknown, schema: Record<string, unknown>): void {
  const type = schema.type;
  if (type === "object" || Array.isArray(schema.required)) {
    if (!isPlainObject(value)) throw new ModelError("bad_output", "模型输出不是 JSON 对象");
    const required = Array.isArray(schema.required) ? schema.required : [];
    const missing = required.filter((key) => typeof key === "string" && !(key in value));
    if (missing.length > 0) {
      throw new ModelError("bad_output", `模型输出缺少必填字段：${missing.join(", ")}`);
    }
    return;
  }
  if (type === "array" && !Array.isArray(value)) {
    throw new ModelError("bad_output", "模型输出不是 JSON 数组");
  }
}

function parseJsonOutput(text: string, schema: Record<string, unknown>): unknown {
  let value: unknown;
  try {
    value = JSON.parse(stripCodeFence(text));
  } catch {
    throw new ModelError("bad_output", "模型输出不是合法的 JSON");
  }
  validateMinimal(value, schema);
  return value;
}

/** 把非 2xx 的 HTTP 状态映射成 ModelError。 */
function httpError(status: number, hadImages: boolean): ModelError {
  if (status === 401 || status === 403) return new ModelError("auth", `密钥无效或无权限（HTTP ${status}）`);
  if (status === 429) return new ModelError("quota", "请求过于频繁，已被限流（HTTP 429）", true);
  if (status === 402) return new ModelError("quota", "账户余额不足（HTTP 402）");
  if (status >= 500) return new ModelError("unknown", `服务端错误（HTTP ${status}）`, true);
  if (status === 400 && hadImages) {
    return new ModelError("bad_output", "请求被拒绝（HTTP 400）：所选模型可能不支持图片输入，请换用支持视觉的模型");
  }
  return new ModelError("unknown", `请求失败（HTTP ${status}）`);
}

function abortedError(): ModelError {
  return new ModelError("aborted", "请求已取消");
}

function readUsage(raw: unknown): ModelUsage | undefined {
  if (!isPlainObject(raw)) return undefined;
  const input = raw.prompt_tokens;
  const output = raw.completion_tokens;
  if (typeof input !== "number" || typeof output !== "number") return undefined;
  return { inputTokens: input, outputTokens: output };
}

interface StreamResult {
  text: string;
  model?: string;
  usage?: ModelUsage;
  refused: boolean;
}

/**
 * 读 Chat Completions 的 SSE 流：逐行取 `data:`，累加 choices[0].delta.content，
 * 每收到新文字就把累计文字交给 onText。推理模型的 reasoning_content 不展示也不计入结果。
 */
async function readStream(
  response: Response,
  onText: (textSoFar: string) => void,
  signal: AbortSignal | undefined,
): Promise<StreamResult> {
  if (!response.body) throw new ModelError("bad_output", "流式响应没有内容");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const result: StreamResult = { text: "", refused: false };
  let buffer = "";
  let done = false;

  const handleLine = (line: string): void => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) return;
    const data = trimmed.slice(5).trim();
    if (data === "[DONE]") {
      done = true;
      return;
    }
    let chunk: unknown;
    try {
      chunk = JSON.parse(data);
    } catch {
      throw new ModelError("bad_output", "流式响应里有无法解析的数据");
    }
    if (!isPlainObject(chunk)) return;
    if (typeof chunk.model === "string") result.model = chunk.model;
    const usage = readUsage(chunk.usage);
    if (usage) result.usage = usage;
    const choice = Array.isArray(chunk.choices) ? chunk.choices[0] : undefined;
    if (!isPlainObject(choice)) return;
    if (choice.finish_reason === "content_filter") result.refused = true;
    const delta = isPlainObject(choice.delta) ? choice.delta : undefined;
    if (typeof delta?.refusal === "string" && delta.refusal) result.refused = true;
    if (typeof delta?.content === "string" && delta.content !== "") {
      result.text += delta.content;
      try {
        onText(result.text);
      } catch {
        // 调用方的回调出错不影响请求本身。
      }
    }
  };

  try {
    while (!done) {
      const { value, done: finished } = await reader.read();
      if (finished) break;
      buffer += decoder.decode(value, { stream: true });
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        handleLine(buffer.slice(0, newline));
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf("\n");
      }
    }
    buffer += decoder.decode();
    if (buffer) handleLine(buffer);
  } catch (error) {
    if (signal?.aborted) throw abortedError();
    if (error instanceof ModelError) throw error;
    throw new ModelError("network", `读取流式响应失败：${error instanceof Error ? error.message : String(error)}`, true);
  } finally {
    if (!done) void reader.cancel().catch(() => undefined);
  }
  if (signal?.aborted) throw abortedError();
  return result;
}

export function createOpenAiCompatibleGateway(options: OpenAiCompatibleGatewayOptions): ModelGateway {
  const endpoint = `${options.baseUrl.replace(/\/+$/, "")}/chat/completions`;

  return {
    async complete(request: ModelRequest): Promise<ModelResponse> {
      const { signal } = request;
      if (signal?.aborted) throw abortedError();

      const model = options.models?.[request.purpose] ?? options.model;
      const system = request.jsonSchema ? request.system + jsonInstruction(request.jsonSchema) : request.system;
      const messages: ChatMessage[] = [{ role: "system", content: system }, ...request.turns.map(toMessage)];
      const hadImages = request.turns.some((turn) => (turn.images?.length ?? 0) > 0);

      // 调用方给了 onText 才走流式（SSE），否则一次性返回。两种方式的最终结果一致。
      const streaming = request.onText !== undefined;
      // 默认取全局 fetch：这是端口注入的缺省值，调用时再取，方便各端替换。
      const doFetch = options.fetch ?? globalThis.fetch;
      const init: RequestInit = {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${options.apiKey}`,
        },
        body: JSON.stringify({
          ...(options.extraBodyByPurpose?.[request.purpose] ?? options.extraBody),
          ...(streaming
            ? { model, messages, stream: true, stream_options: { include_usage: true } }
            : { model, messages, stream: false }),
        }),
      };
      if (signal) init.signal = signal;

      let response: Response;
      try {
        response = await doFetch(endpoint, init);
      } catch (error) {
        if (signal?.aborted) throw abortedError();
        throw new ModelError("network", `网络请求失败：${error instanceof Error ? error.message : String(error)}`, true);
      }

      if (!response.ok) throw httpError(response.status, hadImages);

      if (streaming) {
        const streamed = await readStream(response, request.onText!, signal);
        if (streamed.refused) throw new ModelError("refused", "模型拒绝回答");
        const result: ModelResponse = { text: streamed.text, model: streamed.model ?? model };
        if (streamed.usage) result.usage = streamed.usage;
        if (request.jsonSchema) result.json = parseJsonOutput(streamed.text, request.jsonSchema);
        return result;
      }

      let body: unknown;
      try {
        body = await response.json();
      } catch (error) {
        if (signal?.aborted) throw abortedError();
        throw new ModelError("bad_output", `响应不是合法的 JSON：${error instanceof Error ? error.message : String(error)}`);
      }
      if (signal?.aborted) throw abortedError();

      const choice = isPlainObject(body) && Array.isArray(body.choices) ? body.choices[0] : undefined;
      if (!isPlainObject(choice) || !isPlainObject(choice.message)) {
        throw new ModelError("bad_output", "响应里没有 choices[0].message");
      }
      const message = choice.message;
      if (choice.finish_reason === "content_filter" || (typeof message.refusal === "string" && message.refusal)) {
        throw new ModelError("refused", "模型拒绝回答");
      }
      if (typeof message.content !== "string") {
        throw new ModelError("bad_output", "响应里没有文字内容");
      }

      const text = message.content;
      const result: ModelResponse = {
        text,
        model: isPlainObject(body) && typeof body.model === "string" ? body.model : model,
      };
      const usage = readUsage(isPlainObject(body) ? body.usage : undefined);
      if (usage) result.usage = usage;
      if (request.jsonSchema) result.json = parseJsonOutput(text, request.jsonSchema);
      return result;
    },
  };
}
