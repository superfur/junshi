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
  PartialAdvisorReply,
  ProfileStore,
  SafetyGate,
} from "../contracts/modules.ts";
import type { Diagnostics } from "../contracts/ports.ts";
import { buildContext, requiresReview, type FastPathInput } from "./fast.ts";
import type { Transcript } from "../contracts/chat.ts";
import { rethrowIfAborted, throwIfAborted, withSignal } from "../abort.ts";
import { retryOnBadOutput } from "../retry.ts";
import { safeNotify } from "../streaming.ts";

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
  /** 用户取消本轮时触发；优先于 material.signal。 */
  signal?: AbortSignal;
  /** 界面明确知道用户要不要话术时传入；不传由模型判断。 */
  wantScripts?: boolean;
  /**
   * 本次咨询针对的对象。没有对话材料时，靠它带上档案与记忆、并让提炼出的记忆有所归属；
   * 有材料且材料里也有 contactId 时，以材料为准。
   */
  contactId?: string;
  /**
   * 中间进度：advising 是回答生成中的半成品（网关支持流式时，可多次）；
   * advised 是回答定稿，此后可能还要提炼记忆。半成品里的话术不得提供复制。
   * 回调里抛的错会被吞掉。
   */
  onProgress?: (progress: SlowPathProgress) => void;
}

export type SlowPathProgress =
  | { stage: "advising"; partial: PartialAdvisorReply }
  | { stage: "advised"; reply: AdvisorReply };

export type SlowPathResult =
  | { status: "needs_review"; transcript: Transcript }
  | { status: "halted"; verdict: Exclude<GateVerdict, { kind: "pass" }> }
  | { status: "ok"; reply: AdvisorReply; proposedFacts: Array<Omit<MemoryFact, "id">> };

export async function runSlowPath(deps: SlowPathDeps, input: SlowPathInput): Promise<SlowPathResult> {
  const material = input.material;
  if (material && requiresReview(material.transcript)) {
    return { status: "needs_review", transcript: material.transcript };
  }

  const signal = input.signal ?? material?.signal;
  throwIfAborted(signal);

  // 没有对话材料时，仍用用户这句话过一遍安全闸。
  const base: FastPathInput = material ?? { transcript: { source: "paste", confirmed: true, messages: [] } };
  const contactId = base.transcript.contactId ?? input.contactId;
  const context = await buildContext(deps.profiles, {
    ...base,
    transcript: { ...base.transcript, ...(contactId ? { contactId } : {}) },
    ...withSignal(signal),
  });
  const gateContext = { ...context, userNote: [context.userNote, input.message].filter(Boolean).join("\n") };

  const verdict = deps.gate.check(gateContext);
  deps.diagnostics?.emit({ step: "gate", data: { kind: verdict.kind } });
  if (verdict.kind !== "pass") return { status: "halted", verdict };

  const advisorInput = {
    history: input.history,
    message: input.message,
    // 有对话材料或指定了对象时，把档案与记忆一并交给军师。
    ...(material || context.contact ? { context } : {}),
    ...(context.contact ? { contactId: context.contact.id } : {}),
    ...(input.wantScripts === undefined ? {} : { wantScripts: input.wantScripts }),
    ...withSignal(signal),
  };
  const notify = (progress: SlowPathProgress): void => {
    if (!signal?.aborted) safeNotify(input.onProgress, progress);
  };
  const reply = await retryOnBadOutput(
    "advise",
    () =>
      deps.advisor.advise(
        advisorInput,
        input.onProgress ? { onPartial: (partial) => notify({ stage: "advising", partial }) } : undefined,
      ),
    { signal, diagnostics: deps.diagnostics },
  );
  throwIfAborted(signal);
  notify({ stage: "advised", reply });

  let proposedFacts: Array<Omit<MemoryFact, "id">> = [];
  if (deps.memory && context.contact) {
    try {
      proposedFacts = await deps.memory.extract(advisorInput, reply, context.facts);
    } catch (error) {
      // 用户取消要继续往上抛；记忆提炼的其他失败不影响回答，只记一条诊断。
      rethrowIfAborted(error, signal);
      deps.diagnostics?.emit({ step: "memory_failed" });
    }
  }
  return { status: "ok", reply, proposedFacts };
}
