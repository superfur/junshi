import { describe, expect, test } from "bun:test";
import { ModelError } from "./contracts/ports.ts";
import { retryOnBadOutput } from "./retry.ts";
import { RecordingDiagnostics } from "./testing/index.ts";

function flaky(errors: Error[], value = "好") {
  let calls = 0;
  return {
    get calls() {
      return calls;
    },
    run: async () => {
      calls++;
      const error = errors.shift();
      if (error) throw error;
      return value;
    },
  };
}

describe("输出不合法时重试", () => {
  test("第一次 bad_output、第二次成功：返回第二次的结果，并记一条诊断", async () => {
    const f = flaky([new ModelError("bad_output", "缺少必填字段：action")]);
    const diagnostics = new RecordingDiagnostics();
    expect(await retryOnBadOutput("judge", f.run, { diagnostics })).toBe("好");
    expect(f.calls).toBe(2);
    expect(diagnostics.events).toEqual([{ step: "retry", data: { of: "judge", attempt: 1 } }]);
  });

  test("连续两次 bad_output：只重试一次，抛出第二次的错误", async () => {
    const second = new ModelError("bad_output", "第二次");
    const f = flaky([new ModelError("bad_output", "第一次"), second]);
    await expect(retryOnBadOutput("judge", f.run)).rejects.toBe(second);
    expect(f.calls).toBe(2);
  });

  test("其他错误不重试", async () => {
    for (const code of ["auth", "quota", "network", "refused", "aborted"] as const) {
      const f = flaky([new ModelError(code, code)]);
      await expect(retryOnBadOutput("judge", f.run)).rejects.toBeInstanceOf(ModelError);
      expect(f.calls).toBe(1);
    }
    const plain = flaky([new Error("普通错误")]);
    await expect(retryOnBadOutput("judge", plain.run)).rejects.toThrow("普通错误");
    expect(plain.calls).toBe(1);
  });

  test("已取消时不再重试", async () => {
    const controller = new AbortController();
    controller.abort();
    const f = flaky([new ModelError("bad_output", "x")]);
    await expect(retryOnBadOutput("judge", f.run, { signal: controller.signal })).rejects.toBeDefined();
    expect(f.calls).toBe(1);
  });
});
