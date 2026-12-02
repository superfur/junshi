/** 把错误翻译成人话。只用错误码和代码里写好的文案，不回显请求内容。 */
import { ModelError, type ModelErrorCode } from "@junshi/engine";
import { StorageUnavailableError } from "./storage.ts";

const MESSAGES: Record<ModelErrorCode, string> = {
  auth: "密钥无效或没有权限。请到设置里检查密钥和服务商。",
  quota: "额度不足或请求太频繁。稍等再试，或检查账户余额。",
  network: "连不上模型服务。检查网络和服务地址；有的服务商不允许浏览器直接访问。",
  timeout: "请求超时了，稍后再试。",
  refused: "模型拒绝了这次请求。",
  bad_output: "模型返回的内容格式不对，这次结果已作废。可以重试。",
  aborted: "已取消。",
  unknown: "模型请求失败，稍后再试。",
};

export interface HumanError {
  title: string;
  /** 网关给的补充说明（代码里写好的文案，不含聊天内容）。 */
  detail?: string;
  retryable: boolean;
  code?: ModelErrorCode;
}

export function humanizeError(error: unknown): HumanError {
  if (error instanceof ModelError) {
    // 输出不合法、超时、未知错误再试一次可能就好；鉴权和余额问题重试没用。
    const retryable = error.retryable || error.code === "bad_output" || error.code === "timeout" || error.code === "unknown";
    return { title: MESSAGES[error.code] ?? MESSAGES.unknown, detail: error.message, retryable, code: error.code };
  }
  if (error instanceof StorageUnavailableError) {
    return { title: error.message, retryable: false };
  }
  return { title: "出了点意外，没有拿到结果。可以重试。", retryable: true };
}
