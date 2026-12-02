/**
 * 取消信号的公共工具。流水线在每一步之前检查一次，各模块把信号原样交给模型网关。
 * 模块里“失败就降级”的 catch 必须先用 rethrowIfAborted 放过取消，不能把用户的取消当成普通失败吞掉。
 */
import { ModelError } from "./contracts/ports.ts";

/** 已取消就抛 ModelError("aborted")。 */
export function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new ModelError("aborted", "已取消");
}

/** 是否属于取消：信号已取消，或错误本身就是取消。 */
export function isAborted(error: unknown, signal?: AbortSignal): boolean {
  return Boolean(signal?.aborted) || (error instanceof ModelError && error.code === "aborted");
}

/** 在降级用的 catch 里调用：取消就继续往上抛，其他错误交给调用方降级。 */
export function rethrowIfAborted(error: unknown, signal?: AbortSignal): void {
  if (isAborted(error, signal)) throw error instanceof ModelError ? error : new ModelError("aborted", "已取消");
}

/** 有信号才带上 signal 字段（开启了 exactOptionalPropertyTypes，不能直接写 signal: undefined）。 */
export function withSignal(signal: AbortSignal | undefined): { signal?: AbortSignal } {
  return signal ? { signal } : {};
}
