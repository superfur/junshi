import { describe, expect, test } from "bun:test";
import Anthropic from "@anthropic-ai/sdk";
import { ModelError, type ModelErrorCode, type ModelPurpose, type ModelRequest } from "../../contracts/ports.ts";
import { createAnthropicGateway, type AnthropicClientLike } from "./anthropic.ts";

type CreateParams = Parameters<AnthropicClientLike["beta"]["messages"]["create"]>[0];
type BetaMessage = Anthropic.Beta.Messages.BetaMessage;

/** 假的 SDK 客户端：记录每次 create 的参数，按顺序回放预设应答或异常。 */
class FakeClient implements AnthropicClientLike {
  readonly calls: Array<{ params: CreateParams; options: { signal?: AbortSignal } | undefined }> = [];
  private readonly queue: Array<Partial<BetaMessage> | Error>;
  constructor(replies: Array<Partial<BetaMessage> | Error>) {
    this.queue = [...replies];
  }
  beta = {
    messages: {
      create: async (params: CreateParams, options?: { signal?: AbortSignal }) => {
        this.calls.push({ params, options });
        const next = this.queue.shift();
        if (!next) throw new Error("FakeClient：没有预设应答");
        if (next instanceof Error) throw next;
        return message(next);
      },
    },
  };
}

function message(partial: Partial<BetaMessage>): BetaMessage {
  return {
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: "claude-opus-5-5",
    content: [{ type: "text", text: "好的", citations: null }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 12, output_tokens: 3 },
    ...partial,
  } as BetaMessage;
}

function textReply(text: string, extra: Partial<BetaMessage> = {}): Partial<BetaMessage> {
  return { content: [{ type: "text", text, citations: null }], ...extra } as Partial<BetaMessage>;
}

function req(purpose: ModelPurpose, extra: Partial<ModelRequest> = {}): ModelRequest {
  return { purpose, system: "你是测试助手", turns: [{ role: "user", text: "你好" }], ...extra };
}

async function catchModelError(promise: Promise<unknown>): Promise<ModelError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ModelError);
    return error as ModelError;
  }
  throw new Error("预期抛出 ModelError，但没有抛");
}

const purposes: Array<[ModelPurpose, "low" | "medium"]> = [
  ["route", "low"],
  ["judge", "low"],
  ["check", "low"],
  ["memory", "low"],
  ["draft", "medium"],
  ["advise", "medium"],
  ["vision", "medium"],
];

describe("createAnthropicGateway", () => {
  test("各用途使用默认模型和对应的推理强度", async () => {
    const client = new FakeClient(purposes.map(() => textReply("好")));
    const gateway = createAnthropicGateway({ apiKey: "test-key", client });
    for (const [purpose] of purposes) await gateway.complete(req(purpose));

    purposes.forEach(([, effort], index) => {
      const params = client.calls[index]!.params;
      expect(params.model).toBe("claude-opus-5-5");
      expect(params.output_config?.effort).toBe(effort);
      expect(params.max_tokens).toBe(16000);
    });
  });

  test("options.models 按用途覆盖模型", async () => {
    const client = new FakeClient([textReply("a"), textReply("b")]);
    const gateway = createAnthropicGateway({ apiKey: "k", client, models: { draft: "claude-other" } });
    await gateway.complete(req("draft"));
    await gateway.complete(req("judge"));
    expect(client.calls[0]!.params.model).toBe("claude-other");
    expect(client.calls[1]!.params.model).toBe("claude-opus-5-5");
  });

  test("请求体不含被禁止的参数，并开启服务端拒答回退", async () => {
    const client = new FakeClient([textReply("好")]);
    await createAnthropicGateway({ apiKey: "k", client }).complete(req("judge"));
    const params = client.calls[0]!.params as unknown as Record<string, unknown>;
    for (const key of ["temperature", "top_p", "top_k", "thinking", "tool_choice", "budget_tokens"]) {
      expect(params).not.toHaveProperty(key);
    }
    expect(params.betas).toEqual(["server-side-fallback-2026-07-01"]);
    expect(params.fallbacks).toBe("default");
    expect(params.system).toBe("你是测试助手");
  });

  test("返回文本、用量和实际应答的模型", async () => {
    const client = new FakeClient([textReply("回复正文", { model: "claude-served" })]);
    const res = await createAnthropicGateway({ apiKey: "k", client }).complete(req("draft"));
    expect(res).toEqual({ text: "回复正文", model: "claude-served", usage: { inputTokens: 12, outputTokens: 3 } });
  });

  test("图片按 base64 块发送，排在文字之前", async () => {
    const client = new FakeClient([textReply("看到了")]);
    await createAnthropicGateway({ apiKey: "k", client }).complete(
      req("vision", { turns: [{ role: "user", text: "这是什么", images: [{ mediaType: "image/png", data: "AAAA" }] }] }),
    );
    expect(client.calls[0]!.params.messages).toEqual([
      {
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } },
          { type: "text", text: "这是什么" },
        ],
      },
    ]);
  });

  describe("结构化输出", () => {
    const schema = {
      type: "object",
      properties: { action: { type: "string", enum: ["reply", "wait"] }, score: { type: "number" } },
      required: ["action", "score"],
      additionalProperties: false,
    };

    test("带 jsonSchema 时发送 output_config.format 并返回解析结果", async () => {
      const client = new FakeClient([textReply('{"action":"reply","score":0.8}')]);
      const res = await createAnthropicGateway({ apiKey: "k", client }).complete(req("judge", { jsonSchema: schema }));
      expect(client.calls[0]!.params.output_config).toEqual({
        effort: "low",
        format: { type: "json_schema", schema },
      });
      expect(res.json).toEqual({ action: "reply", score: 0.8 });
    });

    test("不带 jsonSchema 时不发 format，也没有 json", async () => {
      const client = new FakeClient([textReply("纯文本")]);
      const res = await createAnthropicGateway({ apiKey: "k", client }).complete(req("draft"));
      expect(client.calls[0]!.params.output_config).toEqual({ effort: "medium" });
      expect(res.json).toBeUndefined();
    });

    for (const [name, text] of [
      ["不是 JSON", "不是 JSON"],
      ["缺必填字段", '{"action":"reply"}'],
      ["枚举外的值", '{"action":"attack","score":1}'],
      ["类型不对", '{"action":"reply","score":"高"}'],
      ["多余字段", '{"action":"reply","score":1,"extra":true}'],
    ] as const) {
      test(`输出非法（${name}）抛 bad_output`, async () => {
        const client = new FakeClient([textReply(text)]);
        const error = await catchModelError(
          createAnthropicGateway({ apiKey: "k", client }).complete(req("judge", { jsonSchema: schema })),
        );
        expect(error.code).toBe("bad_output");
      });
    }

    test("输出被截断抛 bad_output", async () => {
      const client = new FakeClient([textReply('{"action":', { stop_reason: "max_tokens" })]);
      const error = await catchModelError(
        createAnthropicGateway({ apiKey: "k", client }).complete(req("judge", { jsonSchema: schema })),
      );
      expect(error.code).toBe("bad_output");
    });
  });

  test("stop_reason 为 refusal 时抛 refused，不读内容", async () => {
    const client = new FakeClient([textReply('{"ok":true}', { stop_reason: "refusal" })]);
    const error = await catchModelError(createAnthropicGateway({ apiKey: "k", client }).complete(req("judge")));
    expect(error.code).toBe("refused");
    expect(error.retryable).toBe(false);
  });

  test("没有文字内容抛 bad_output", async () => {
    const client = new FakeClient([{ content: [] }]);
    const error = await catchModelError(createAnthropicGateway({ apiKey: "k", client }).complete(req("draft")));
    expect(error.code).toBe("bad_output");
  });

  describe("异常映射", () => {
    const cases: Array<[string, Error, ModelErrorCode, boolean]> = [
      ["鉴权失败", new Anthropic.AuthenticationError(401, undefined, "bad key", new Headers()), "auth", false],
      ["没有权限", new Anthropic.PermissionDeniedError(403, undefined, "forbidden", new Headers()), "auth", false],
      ["限流", new Anthropic.RateLimitError(429, undefined, "slow down", new Headers()), "quota", true],
      ["余额不足", new Anthropic.PaymentRequiredError(402, undefined, "pay", new Headers()), "quota", false],
      ["连接失败", new Anthropic.APIConnectionError({ message: "offline" }), "network", true],
      ["连接超时", new Anthropic.APIConnectionTimeoutError(), "timeout", true],
      ["服务端错误", new Anthropic.InternalServerError(500, undefined, "boom", new Headers()), "unknown", true],
      ["请求不合法", new Anthropic.BadRequestError(400, undefined, "bad", new Headers()), "unknown", false],
      ["非 SDK 异常", new Error("其他"), "unknown", false],
      ["用户取消", new Anthropic.APIUserAbortError(), "aborted", false],
    ];
    for (const [name, thrown, code, retryable] of cases) {
      test(`${name} → ${code}（retryable=${retryable}）`, async () => {
        const client = new FakeClient([thrown]);
        const error = await catchModelError(createAnthropicGateway({ apiKey: "k", client }).complete(req("judge")));
        expect(error.code).toBe(code);
        expect(error.retryable).toBe(retryable);
      });
    }
  });

  describe("取消", () => {
    test("signal 透传给 SDK", async () => {
      const controller = new AbortController();
      const client = new FakeClient([textReply("好")]);
      await createAnthropicGateway({ apiKey: "k", client }).complete(req("judge", { signal: controller.signal }));
      expect(client.calls[0]!.options?.signal).toBe(controller.signal);
    });

    test("已取消的 signal 不发请求，直接抛 aborted", async () => {
      const controller = new AbortController();
      controller.abort();
      const client = new FakeClient([textReply("好")]);
      const error = await catchModelError(
        createAnthropicGateway({ apiKey: "k", client }).complete(req("judge", { signal: controller.signal })),
      );
      expect(error.code).toBe("aborted");
      expect(client.calls).toHaveLength(0);
    });
  });

  test("不注入客户端时能创建网关（不发请求）", () => {
    expect(() => createAnthropicGateway({ apiKey: "test-key" })).not.toThrow();
  });
});

describe("Anthropic 网关：流式", () => {
  /** 带 stream 的假客户端：按片段触发 text 事件，再交出最终消息。 */
  function streamingClient(pieces: string[], final: Partial<BetaMessage>) {
    const calls = { create: 0, stream: 0 };
    const client: AnthropicClientLike = {
      beta: {
        messages: {
          create: async () => {
            calls.create++;
            return message(final);
          },
          stream: () => {
            calls.stream++;
            let listener: ((delta: string, snapshot: string) => void) | undefined;
            return {
              on: (_event: "text", l: (delta: string, snapshot: string) => void) => {
                listener = l;
              },
              finalMessage: async () => {
                let snapshot = "";
                for (const piece of pieces) {
                  snapshot += piece;
                  listener?.(piece, snapshot);
                }
                return message(final);
              },
            };
          },
        },
      },
    };
    return { client, calls };
  }

  test("带 onText 时走 stream，回调累计文字；结果与非流式相同", async () => {
    const { client, calls } = streamingClient(['{"a":', '"好"}'], textReply('{"a":"好"}'));
    const gateway = createAnthropicGateway({ apiKey: "k", client });
    const seen: string[] = [];
    const result = await gateway.complete(
      req("judge", { jsonSchema: { type: "object", properties: { a: { type: "string" } }, required: ["a"] }, onText: (t) => seen.push(t) }),
    );
    expect(calls).toEqual({ create: 0, stream: 1 });
    expect(seen).toEqual(['{"a":', '{"a":"好"}']);
    expect(result.json).toEqual({ a: "好" });
  });

  test("不带 onText 时仍用 create；客户端没有 stream 时即使带 onText 也退回 create", async () => {
    const { client, calls } = streamingClient([], textReply("好"));
    await createAnthropicGateway({ apiKey: "k", client }).complete(req("route"));
    expect(calls).toEqual({ create: 1, stream: 0 });

    const plain = new FakeClient([textReply("好")]);
    const result = await createAnthropicGateway({ apiKey: "k", client: plain }).complete(req("route", { onText: () => {} }));
    expect(result.text).toBe("好");
    expect(plain.calls.length).toBe(1);
  });
});
