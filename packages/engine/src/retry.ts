/**
 * 模型输出不合法时重试一次。
 *
 * OpenAI 兼容接口不强制结构化输出，模型偶尔会漏字段或给出不在枚举里的值（实测约百分之一）。
 * 重试拿到的仍是模型的真实输出，不是编造的默认值；第二次还不合法就照常抛错。
 * 只对 bad_output 重试：鉴权、限流、网络、拒答、取消都不重试。
 */
import { ModelError, type Diagnostics } from "./contracts/ports.ts";
import { throwIfAborted } from "./abort.ts";

/** 总共最多尝试几次。 */
export const MAX_ATTEMPTS = 2;

export async function retryOnBadOutput<T>(
  step: string,
  run: () => Promise<T>,
  options: { signal?: AbortSignal | undefined; diagnostics?: Diagnostics | undefined } = {},
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      const retryable = error instanceof ModelError && error.code === "bad_output" && attempt < MAX_ATTEMPTS;
      if (!retryable) throw error;
      throwIfAborted(options.signal);
      // 诊断只记步骤和次数，不记模型输出。
      options.diagnostics?.emit({ step: "retry", data: { of: step, attempt } });
    }
  }
}
