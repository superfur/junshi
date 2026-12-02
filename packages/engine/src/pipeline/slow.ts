/**
 * 慢路：“问军师”。带着对话材料和档案做多轮咨询。
 *
 *   核对 → 安全闸 → 军师回答 → 提炼记忆（仅提议，不写入）
 *
 * 记忆写入必须经用户同意，所以这里只返回待确认的事实，由界面调用 ProfileStore 写入。
 */
import type {
  Advisor,
  AdvisorReply,
  AdvisorTurn,
  GateVerdict,
  MemoryExtractor,
  MemoryFact,
  ProfileStore,
  SafetyGate,
} from "../contracts/modules.ts";
import type { Diagnostics } from "../contracts/ports.ts";
import { buildContext, requiresReview, type FastPathInput } from "./fast.ts";
import type { Transcript } from "../contracts/chat.ts";

export interface SlowPathDeps {
  gate: SafetyGate;
  advisor: Advisor;
  profiles: ProfileStore;
  /** 不提供则不提炼记忆。 */
  memory?: MemoryExtractor;
  diagnostics?: Diagnostics;
}

export interface SlowPathInput {
  history: AdvisorTurn[];
  message: string;
  /** 用户带来的对话材料及其目标、口吻；纯提问时不填。 */
  material?: FastPathInput;
}

export type SlowPathResult =
  | { status: "needs_review"; transcript: Transcript }
  | { status: "halted"; verdict: Exclude<GateVerdict, { kind: "pass" }> }
  | { status: "ok"; reply: AdvisorReply; proposedFacts: Array<Omit<MemoryFact, "id">> };

export async function runSlowPath(deps: SlowPathDeps, input: SlowPathInput): Promise<SlowPathResult> {
  const material = input.material;
  if (material && requiresReview(material.transcript)) {
    return { status: "needs_review", transcript: material.transcript };
  }

  // 没有对话材料时，仍用用户这句话过一遍安全闸。
  const context = await buildContext(
    deps.profiles,
    material ?? { transcript: { source: "paste", confirmed: true, messages: [] } },
  );
  const gateContext = { ...context, userNote: [context.userNote, input.message].filter(Boolean).join("\n") };

  const verdict = deps.gate.check(gateContext);
  deps.diagnostics?.emit({ step: "gate", data: { kind: verdict.kind } });
  if (verdict.kind !== "pass") return { status: "halted", verdict };

  const advisorInput = {
    history: input.history,
    message: input.message,
    ...(material ? { context } : {}),
  };
  const reply = await deps.advisor.advise(advisorInput);

  let proposedFacts: Array<Omit<MemoryFact, "id">> = [];
  if (deps.memory && context.contact) {
    try {
      proposedFacts = await deps.memory.extract(advisorInput, reply, context.facts);
    } catch {
      // 记忆提炼失败不影响回答；只记一条诊断。
      deps.diagnostics?.emit({ step: "memory_failed" });
    }
  }
  return { status: "ok", reply, proposedFacts };
}
