import { describe, expect, test } from "bun:test";
import { ModelError } from "../contracts/ports.ts";
import { FakeGateway } from "../testing/index.ts";
import { createRecognizer } from "./recognizer.ts";

const image = { mediaType: "image/jpeg" as const, data: "AAAA" };

describe("截图识别", () => {
  test("按用途 vision 调用，带图片和结构", async () => {
    const gateway = new FakeGateway([{ json: { messages: [{ side: "other", text: "周六有空吗" }] } }]);
    const result = await createRecognizer({ gateway }).recognize([image, image]);
    expect(result).toEqual([{ side: "other", text: "周六有空吗" }]);
    const request = gateway.requests[0]!;
    expect(request.purpose).toBe("vision");
    expect(request.jsonSchema).toBeDefined();
    expect(request.turns[0]!.images).toHaveLength(2);
  });

  test("认不出的说话人为 null，空文字和非对象条目被丢弃，文字去掉首尾空白", async () => {
    const gateway = new FakeGateway([
      {
        json: {
          messages: [
            { side: "unknown", text: " 在吗 " },
            { side: "me", text: "   " },
            "垃圾",
            { side: "me", text: 42 },
            { side: "me", text: "在" },
          ],
        },
      },
    ]);
    expect(await createRecognizer({ gateway }).recognize([image])).toEqual([
      { side: null, text: "在吗" },
      { side: "me", text: "在" },
    ]);
  });

  test("输出不是消息列表时抛 bad_output", async () => {
    const gateway = new FakeGateway([{ json: { text: "识别失败" } }]);
    const error = await createRecognizer({ gateway }).recognize([image]).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ModelError);
    expect((error as ModelError).code).toBe("bad_output");
  });

  test("没有图片时不调用模型", async () => {
    const gateway = new FakeGateway();
    expect(await createRecognizer({ gateway }).recognize([])).toEqual([]);
    expect(gateway.requests).toHaveLength(0);
  });

  test("取消信号原样交给网关", async () => {
    const gateway = new FakeGateway([{ json: { messages: [] } }]);
    const controller = new AbortController();
    await createRecognizer({ gateway }).recognize([image], { signal: controller.signal });
    expect(gateway.requests[0]!.signal).toBe(controller.signal);
  });
});
