/**
 * 仅开发环境：离线测试网关。通过 URL 参数 ?offline=<模式> 启用，不发任何网络请求。
 *
 * - 错误模式（auth / quota / network / timeout / refused / bad_output / unknown）：每次调用都抛对应的 ModelError，
 *   用来检查报错展示。
 * - demo：按用途返回写死的样例 JSON，只用来检查页面布局。界面会全程显示醒目横幅，说明这些不是模型输出。
 *
 * 只能经 main.tsx 里 `if (import.meta.env.DEV)` 分支动态导入；生产构建会把整个分支和本文件剔除。
 */
import { ModelError, type ModelErrorCode, type ModelGateway, type ModelPurpose } from "@junshi/engine";

const ERROR_CODES: ModelErrorCode[] = ["auth", "quota", "network", "timeout", "refused", "bad_output", "unknown"];

const DEMO: Record<ModelPurpose, unknown> = {
  vision: {
    messages: [
      { side: "other", text: "样例·周六有空吗" },
      { side: "me", text: "样例·怎么啦" },
      { side: "unknown", text: "样例·说话人不明的一条" },
    ],
  },
  judge: {
    intent: "样例·可能想约你周六见面",
    intentConfidence: 0.5,
    risk: "low",
    facts: [{ statement: "样例·对方问周六有没有空", quote: "周六有空吗" }],
    hypotheses: ["样例·对方可能已有安排想法"],
    unknowns: ["样例·具体想做什么"],
    action: "acknowledge",
    recommendation: "样例·直接回答并顺势问一句",
    nextStep: "样例·看对方是否给出具体安排",
    stopCondition: "样例·对方说算了就不追问",
  },
  draft: {
    candidates: [
      { text: "样例·有空呀，怎么啦？", reason: "样例·直接回应", tradeoff: "样例·主动权交给对方" },
      { text: "样例·周六下午有空，你想去哪？", reason: "样例·顺势推进", tradeoff: "样例·稍显主动" },
    ],
  },
  check: {
    results: [
      { index: 0, blocked: "none", goal: 4, expression: 4 },
      { index: 1, blocked: "new_commitment", goal: 3, expression: 4 },
    ],
  },
  route: { ids: ["knowledge/06"] },
  advise: {
    support: "样例·被问有没有空时有点紧张很正常。",
    facts: ["样例·对方主动问了周六"],
    hypotheses: ["样例·对方可能想约你"],
    unknowns: ["样例·具体安排"],
    advice: "样例·先确认对方的想法，再给一个具体时间。",
    action: "样例·今晚回复，看对方是否提出安排。",
    // 样例里备一条话术：界面勾了“要话术”时引擎会保留它，没勾时按 scriptsRequested=false 丢弃。
    scriptsRequested: false,
    scripts: [{ text: "样例·周六下午有空，你想去哪？", reason: "样例·给出具体时间", tradeoff: "样例·稍显主动" }],
    memoryUsed: [],
  },
  memory: { facts: [{ text: "样例·对方周末通常有空" }] },
};

export interface OfflineGateway {
  mode: string;
  gateway: ModelGateway;
}

export function createOfflineGateway(mode: string): OfflineGateway | undefined {
  if (ERROR_CODES.includes(mode as ModelErrorCode)) {
    const code = mode as ModelErrorCode;
    return {
      mode,
      gateway: {
        async complete() {
          await new Promise((resolve) => setTimeout(resolve, 300));
          throw new ModelError(code, `离线测试网关模拟的 ${code} 错误`, code === "quota" || code === "network");
        },
      },
    };
  }
  // slow：和 demo 一样，但每次调用等 2.5 秒，用来看分阶段展示。
  if (mode === "demo" || mode === "slow") {
    const wait = mode === "slow" ? 2500 : 300;
    return {
      mode,
      gateway: {
        async complete(request) {
          await new Promise((resolve) => setTimeout(resolve, wait));
          const json = DEMO[request.purpose];
          if (!request.jsonSchema) return { text: "OK", model: "offline-demo" };
          return { text: JSON.stringify(json), json, model: "offline-demo" };
        },
      },
    };
  }
  return undefined;
}
