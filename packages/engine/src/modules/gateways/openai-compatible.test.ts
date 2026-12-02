import { describe, expect, test } from "bun:test";
import { ModelError } from "../../contracts/ports.ts";
import type { ModelRequest } from "../../contracts/ports.ts";
import { createOpenAiCompatibleGateway } from "./openai-compatible.ts";

interface Call {
  url: string;
  init: RequestInit;
  body: any;
}

type Reply = Response | Error | ((init: RequestInit) => Promise<Response>);

/** 假 fetch：按顺序回放预设应答，并记录每次请求。 */
function fakeFetch(replies: Reply[]) {
  const calls: Call[] = [];
  const queue = [...replies];
  const fn = (async (input: string | URL | Request, init: RequestInit = {}) => {
    calls.push({ url: String(input), init, body: JSON.parse(String(init.body)) });
    const next = queue.shift();
    if (!next) throw new Error("假 fetch 没有预设应答");
    if (next instanceof Error) throw next;
    if (typeof next === "function") return next(init);
    return next;
  }) as typeof fetch;
  return { fn, calls };
}

function okReply(content: string | null, extra: Record<string, unknown> = {}): Response {
  return Response.json({
    id: "cmpl-1",
    model: "served-model",
    choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }],
    usage: { prompt_tokens: 12, completion_tokens: 34 },
    ...extra,
  });
}

function gatewayWith(replies: Reply[], baseUrl = "https://api.example.test/v1") {
  const fake = fakeFetch(replies);
  const gateway = createOpenAiCompatibleGateway({
    baseUrl,
    apiKey: "test-key",
    model: "default-model",
    models: { vision: "vision-model" },
    fetch: fake.fn,
  });
  return { gateway, calls: fake.calls };
}

const baseRequest: ModelRequest = {
  purpose: "judge",
  system: "你是测试助手。",
  turns: [{ role: "user", text: "你好" }],
};

const schema = {
  type: "object",
  properties: { action: { type: "string" }, risk: { type: "string" } },
  required: ["action", "risk"],
};

async function expectModelError(promise: Promise<unknown>, code: string, retryable: boolean): Promise<ModelError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ModelError);
    const modelError = error as ModelError;
    expect(modelError.code).toBe(code as ModelError["code"]);
    expect(modelError.retryable).toBe(retryable);
    return modelError;
  }
  throw new Error(`应当抛出 ModelError(${code})`);
}

describe("请求构造", () => {
  test("baseUrl 不带斜杠", async () => {
    const { gateway, calls } = gatewayWith([okReply("hi")], "https://api.example.test/v1");
    await gateway.complete(baseRequest);
    expect(calls[0]!.url).toBe("https://api.example.test/v1/chat/completions");
  });

  test("baseUrl 带斜杠（一个或多个）", async () => {
    const one = gatewayWith([okReply("hi")], "https://api.example.test/v1/");
    await one.gateway.complete(baseRequest);
    expect(one.calls[0]!.url).toBe("https://api.example.test/v1/chat/completions");

    const many = gatewayWith([okReply("hi")], "https://api.example.test/v1//");
    await many.gateway.complete(baseRequest);
    expect(many.calls[0]!.url).toBe("https://api.example.test/v1/chat/completions");
  });

  test("POST、Bearer 鉴权、系统提示和轮次、按用途选模型", async () => {
    const { gateway, calls } = gatewayWith([okReply("a"), okReply("b")]);
    const result = await gateway.complete({
      ...baseRequest,
      turns: [
        { role: "user", text: "第一句" },
        { role: "assistant", text: "回应" },
        { role: "user", text: "第二句" },
      ],
    });
    const call = calls[0]!;
    expect(call.init.method).toBe("POST");
    const headers = call.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer test-key");
    expect(headers["Content-Type"]).toBe("application/json");
    expect(call.body.model).toBe("default-model");
    expect(call.body.messages).toEqual([
      { role: "system", content: "你是测试助手。" },
      { role: "user", content: "第一句" },
      { role: "assistant", content: "回应" },
      { role: "user", content: "第二句" },
    ]);
    expect(result).toEqual({ text: "a", model: "served-model", usage: { inputTokens: 12, outputTokens: 34 } });

    await gateway.complete({ ...baseRequest, purpose: "vision" });
    expect(calls[1]!.body.model).toBe("vision-model");
  });

  test("图片按 image_url 的 data URL 发送，放在文字之前", async () => {
    const { gateway, calls } = gatewayWith([okReply("看到了")]);
    await gateway.complete({
      ...baseRequest,
      purpose: "vision",
      turns: [
        {
          role: "user",
          text: "这张截图里说了什么",
          images: [
            { mediaType: "image/png", data: "iVBORw0KGgo=" },
            { mediaType: "image/jpeg", data: "/9j/4AAQ" },
          ],
        },
      ],
    });
    expect(calls[0]!.body.messages[1]).toEqual({
      role: "user",
      content: [
        { type: "image_url", image_url: { url: "data:image/png;base64,iVBORw0KGgo=" } },
        { type: "image_url", image_url: { url: "data:image/jpeg;base64,/9j/4AAQ" } },
        { type: "text", text: "这张截图里说了什么" },
      ],
    });
  });

  test("有 jsonSchema 时系统提示末尾附上 schema 并要求只输出 JSON", async () => {
    const { gateway, calls } = gatewayWith([okReply('{"action":"wait","risk":"low"}')]);
    await gateway.complete({ ...baseRequest, jsonSchema: schema });
    const system: string = calls[0]!.body.messages[0].content;
    expect(system.startsWith("你是测试助手。")).toBe(true);
    expect(system).toContain("只输出");
    expect(system).toContain("JSON");
    expect(system).toContain(JSON.stringify(schema, null, 2));
  });
});

describe("JSON 输出解析", () => {
  test("纯 JSON", async () => {
    const { gateway } = gatewayWith([okReply('{"action":"wait","risk":"low"}')]);
    const result = await gateway.complete({ ...baseRequest, jsonSchema: schema });
    expect(result.json).toEqual({ action: "wait", risk: "low" });
  });

  test("容忍 ```json 代码围栏", async () => {
    const { gateway } = gatewayWith([okReply('```json\n{"action":"reply","risk":"mid"}\n```')]);
    const result = await gateway.complete({ ...baseRequest, jsonSchema: schema });
    expect(result.json).toEqual({ action: "reply", risk: "mid" });
  });

  test("容忍无语言标记的围栏，以及围栏前后的说明文字", async () => {
    const bare = gatewayWith([okReply('```\n{"action":"a","risk":"b"}\n```')]);
    expect((await bare.gateway.complete({ ...baseRequest, jsonSchema: schema })).json).toEqual({
      action: "a",
      risk: "b",
    });

    const chatty = gatewayWith([okReply('好的，结果如下：\n```json\n{"action":"a","risk":"b"}\n```\n希望有帮助')]);
    expect((await chatty.gateway.complete({ ...baseRequest, jsonSchema: schema })).json).toEqual({
      action: "a",
      risk: "b",
    });
  });

  test("缺必填字段抛 bad_output，不用默认值顶替", async () => {
    const { gateway } = gatewayWith([okReply('{"action":"wait"}')]);
    const error = await expectModelError(gateway.complete({ ...baseRequest, jsonSchema: schema }), "bad_output", false);
    expect(error.message).toContain("risk");
  });

  test("不是合法 JSON 抛 bad_output", async () => {
    const { gateway } = gatewayWith([okReply("我觉得应该等一等")]);
    await expectModelError(gateway.complete({ ...baseRequest, jsonSchema: schema }), "bad_output", false);
  });

  test("schema 要对象却返回数组抛 bad_output", async () => {
    const { gateway } = gatewayWith([okReply("[1,2]")]);
    await expectModelError(gateway.complete({ ...baseRequest, jsonSchema: schema }), "bad_output", false);
  });

  test("没有 jsonSchema 时不解析 json", async () => {
    const { gateway } = gatewayWith([okReply('{"x":1}')]);
    const result = await gateway.complete(baseRequest);
    expect(result.json).toBeUndefined();
    expect(result.text).toBe('{"x":1}');
  });
});

describe("错误映射", () => {
  const cases: Array<[number, string, boolean]> = [
    [401, "auth", false],
    [403, "auth", false],
    [402, "quota", false],
    [429, "quota", true],
    [500, "unknown", true],
    [502, "unknown", true],
    [503, "unknown", true],
  ];
  for (const [status, code, retryable] of cases) {
    test(`HTTP ${status} → ${code}（retryable=${retryable}）`, async () => {
      const { gateway } = gatewayWith([new Response("{}", { status })]);
      await expectModelError(gateway.complete(baseRequest), code, retryable);
    });
  }

  test("fetch 抛错 → network（可重试）", async () => {
    const { gateway } = gatewayWith([new TypeError("fetch failed")]);
    await expectModelError(gateway.complete(baseRequest), "network", true);
  });

  test("带图片时的 400 → bad_output，消息说明模型可能不支持图片", async () => {
    const { gateway } = gatewayWith([new Response('{"error":{"message":"invalid content type"}}', { status: 400 })]);
    const error = await expectModelError(
      gateway.complete({
        ...baseRequest,
        purpose: "vision",
        turns: [{ role: "user", text: "看图", images: [{ mediaType: "image/webp", data: "UklGRg==" }] }],
      }),
      "bad_output",
      false,
    );
    expect(error.message).toContain("不支持图片");
  });

  test("不带图片的 400 → unknown（不可重试）", async () => {
    const { gateway } = gatewayWith([new Response("{}", { status: 400 })]);
    await expectModelError(gateway.complete(baseRequest), "unknown", false);
  });

  test("响应体不是 JSON → bad_output", async () => {
    const { gateway } = gatewayWith([new Response("<html>oops</html>", { status: 200 })]);
    await expectModelError(gateway.complete(baseRequest), "bad_output", false);
  });

  test("没有 choices 或 content 为空 → bad_output", async () => {
    const noChoices = gatewayWith([Response.json({ model: "m", choices: [] })]);
    await expectModelError(noChoices.gateway.complete(baseRequest), "bad_output", false);

    const nullContent = gatewayWith([okReply(null)]);
    await expectModelError(nullContent.gateway.complete(baseRequest), "bad_output", false);
  });

  test("content_filter 或 refusal → refused", async () => {
    const filtered = gatewayWith([
      Response.json({ model: "m", choices: [{ finish_reason: "content_filter", message: { content: "" } }] }),
    ]);
    await expectModelError(filtered.gateway.complete(baseRequest), "refused", false);

    const refusal = gatewayWith([
      Response.json({ model: "m", choices: [{ finish_reason: "stop", message: { content: null, refusal: "不行" } }] }),
    ]);
    await expectModelError(refusal.gateway.complete(baseRequest), "refused", false);
  });
});

describe("取消", () => {
  test("已取消的 signal 不发请求，直接抛 aborted", async () => {
    const { gateway, calls } = gatewayWith([okReply("hi")]);
    const controller = new AbortController();
    controller.abort();
    await expectModelError(gateway.complete({ ...baseRequest, signal: controller.signal }), "aborted", false);
    expect(calls.length).toBe(0);
  });

  test("请求进行中取消，抛 aborted 而不是 network", async () => {
    const controller = new AbortController();
    const { gateway, calls } = gatewayWith([
      (init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        }),
    ]);
    const pending = gateway.complete({ ...baseRequest, signal: controller.signal });
    controller.abort();
    await expectModelError(pending, "aborted", false);
    expect(calls[0]!.init.signal).toBe(controller.signal);
  });
});

/** 按 SSE 格式拼一个流式应答；chunks 可以在任意位置切开，模拟网络分包。 */
function sseReply(events: unknown[], splitEvery = 7): Response {
  const raw = events.map((e) => `data: ${typeof e === "string" ? e : JSON.stringify(e)}\n\n`).join("");
  const bytes = new TextEncoder().encode(raw);
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < bytes.length; i += splitEvery) controller.enqueue(bytes.slice(i, i + splitEvery));
      controller.close();
    },
  });
  return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
}

const delta = (content: string, extra: Record<string, unknown> = {}) => ({
  model: "served-model",
  choices: [{ index: 0, delta: { content }, finish_reason: null, ...extra }],
});

describe("OpenAI 兼容网关：流式", () => {
  test("带 onText 时请求 stream，并按累计文字回调；最终结果与非流式一致", async () => {
    const { gateway, calls } = gatewayWith([
      sseReply([
        { model: "served-model", choices: [{ index: 0, delta: { reasoning_content: "先想想" } }] },
        delta('{"answer":'),
        delta('"你好"}'),
        { model: "served-model", choices: [], usage: { prompt_tokens: 5, completion_tokens: 6 } },
        "[DONE]",
      ]),
    ]);
    const seen: string[] = [];
    const result = await gateway.complete({
      purpose: "judge",
      system: "s",
      turns: [{ role: "user", text: "t" }],
      jsonSchema: { type: "object", required: ["answer"] },
      onText: (text) => seen.push(text),
    });
    expect(calls[0]!.body.stream).toBe(true);
    expect(calls[0]!.body.stream_options).toEqual({ include_usage: true });
    expect(seen).toEqual(['{"answer":', '{"answer":"你好"}']);
    expect(result).toEqual({ text: '{"answer":"你好"}', json: { answer: "你好" }, model: "served-model", usage: { inputTokens: 5, outputTokens: 6 } });
  });

  test("不带 onText 时仍是非流式请求", async () => {
    const { gateway, calls } = gatewayWith([okReply("好")]);
    await gateway.complete({ purpose: "route", system: "s", turns: [{ role: "user", text: "t" }] });
    expect(calls[0]!.body.stream).toBe(false);
  });

  test("流式输出不是合法 JSON 时抛 bad_output；被内容过滤时抛 refused", async () => {
    const bad = gatewayWith([sseReply([delta("不是 JSON"), "[DONE]"])]);
    await expectModelError(
      bad.gateway.complete({ purpose: "judge", system: "s", turns: [{ role: "user", text: "t" }], jsonSchema: { type: "object" }, onText: () => {} }),
      "bad_output",
      false,
    );
    const refused = gatewayWith([sseReply([delta("", { finish_reason: "content_filter" }), "[DONE]"])]);
    await expectModelError(
      refused.gateway.complete({ purpose: "judge", system: "s", turns: [{ role: "user", text: "t" }], onText: () => {} }),
      "refused",
      false,
    );
  });

  test("onText 抛错不影响结果", async () => {
    const { gateway } = gatewayWith([sseReply([delta("好"), "[DONE]"])]);
    const result = await gateway.complete({
      purpose: "route",
      system: "s",
      turns: [{ role: "user", text: "t" }],
      onText: () => {
        throw new Error("界面炸了");
      },
    });
    expect(result.text).toBe("好");
  });

  test("读流中途断开报 network，取消报 aborted", async () => {
    const broken = new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(delta("半"))}\n\n`));
          controller.error(new Error("连接被重置"));
        },
      }),
    );
    const { gateway } = gatewayWith([broken]);
    await expectModelError(
      gateway.complete({ purpose: "route", system: "s", turns: [{ role: "user", text: "t" }], onText: () => {} }),
      "network",
      true,
    );

    const controller = new AbortController();
    const hanging = new Response(
      new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(delta("半"))}\n\n`));
          controller.signal.addEventListener("abort", () => c.error(new DOMException("aborted", "AbortError")));
        },
      }),
    );
    const second = gatewayWith([hanging]);
    const pending = second.gateway.complete({
      purpose: "route",
      system: "s",
      turns: [{ role: "user", text: "t" }],
      signal: controller.signal,
      onText: () => controller.abort(),
    });
    await expectModelError(pending, "aborted", false);
  });
});

describe("OpenAI 兼容网关：附加参数", () => {
  test("extraBody 合并进请求体，但不能覆盖核心字段", async () => {
    const fake = fakeFetch([okReply("好")]);
    const gateway = createOpenAiCompatibleGateway({
      baseUrl: "https://api.example.test",
      apiKey: "k",
      model: "m",
      fetch: fake.fn,
      extraBody: { thinking: { type: "disabled" }, model: "被忽略", stream: true },
    });
    await gateway.complete({ purpose: "route", system: "s", turns: [{ role: "user", text: "t" }] });
    expect(fake.calls[0]!.body).toMatchObject({ thinking: { type: "disabled" }, model: "m", stream: false });
  });

  test("extraBodyByPurpose 按用途整体替换，不合并", async () => {
    const fake = fakeFetch([okReply("好"), okReply("好")]);
    const gateway = createOpenAiCompatibleGateway({
      baseUrl: "https://api.example.test",
      apiKey: "k",
      model: "m",
      fetch: fake.fn,
      extraBody: { thinking: { type: "disabled" } },
      extraBodyByPurpose: { draft: {} },
    });
    await gateway.complete({ purpose: "draft", system: "s", turns: [{ role: "user", text: "t" }] });
    await gateway.complete({ purpose: "judge", system: "s", turns: [{ role: "user", text: "t" }] });
    expect(fake.calls[0]!.body.thinking).toBeUndefined();
    expect(fake.calls[1]!.body.thinking).toEqual({ type: "disabled" });
  });
});
