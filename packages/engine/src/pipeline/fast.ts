/**
 * 快路：点一下 → 几秒内出判断和候选回复。
 *
 *   核对 → 安全闸 → 判断 → 起草 → 检查排序
 *
 * 三步模型调用是串行的，总耗时十几秒。调用方可以传 onProgress：
 * 判断、起草生成过程中持续收到半成品（网关支持流式时），完成时收到定稿，
 * 不必干等到检查结束。
 *
 * 这个文件是架构主干，只做编排，不含任何提示词或业务规则。
 */
import type { GoalId, StyleId, Transcript } from "../contracts/chat.ts";
import type {
  AnalysisContext,
  Candidate,
  CheckedCandidate,
  CheckResult,
  CheckStatus,
  Checker,
  Drafter,
  GateVerdict,
  Judge,
  Judgement,
  PartialCandidate,
  PartialJudgement,
  ProfileStore,
  SafetyGate,
} from "../contracts/modules.ts";
import type { Diagnostics } from "../contracts/ports.ts";
import { throwIfAborted, withSignal } from "../abort.ts";
import { retryOnBadOutput } from "../retry.ts";
import { safeNotify } from "../streaming.ts";

export interface FastPathDeps {
  gate: SafetyGate;
  judge: Judge;
  drafter: Drafter;
  checker: Checker;
  profiles: ProfileStore;
  diagnostics?: Diagnostics;
}

export interface FastPathInput {
  transcript: Transcript;
  goal?: GoalId;
  style?: StyleId;
  userNote?: string;
  /** 用户取消本轮时触发：流水线停在下一步之前，并把信号交给各模块的模型调用。 */
  signal?: AbortSignal;
  /**
   * 中间进度回调，按顺序可能收到：
   * - judging：判断生成中的半成品（可多次，网关不支持流式时没有）；
   * - judged：判断定稿；
   * - drafting：候选生成中的半成品（可多次）；
   * - drafted：起草定稿（没有候选时不报）。
   * judged 之前、drafted 之前的半成品都未经校验；候选在检查完成前界面只能展示、不能提供复制。
   * 回调里抛的错会被吞掉，不影响流水线。
   */
  onProgress?: (progress: FastPathProgress) => void;
}

export type FastPathProgress =
  | { stage: "judging"; partial: PartialJudgement }
  | { stage: "judged"; judgement: Judgement }
  | { stage: "drafting"; judgement: Judgement; partial: PartialCandidate[] }
  | { stage: "drafted"; judgement: Judgement; drafts: Candidate[] };

export type FastPathResult =
  /** 识别来的对话还没经用户核对，界面应先展示核对页。 */
  | { status: "needs_review"; transcript: Transcript }
  /** 没有可分析的内容。 */
  | { status: "empty" }
  /** 安全闸拦下，没有调用任何模型。 */
  | { status: "halted"; verdict: Exclude<GateVerdict, { kind: "pass" }> }
  /** check 为 "failed" 时候选未经把关，界面必须明确提示。 */
  | { status: "ok"; judgement: Judgement; candidates: CheckedCandidate[]; check: CheckStatus };

/** 带进上下文的记忆条数上限。 */
export const MAX_FACTS_IN_CONTEXT = 12;

export function requiresReview(transcript: Transcript): boolean {
  return (transcript.source === "ocr" || transcript.source === "screen") && !transcript.confirmed;
}

export async function buildContext(
  profiles: ProfileStore,
  input: FastPathInput,
): Promise<AnalysisContext> {
  const { transcript } = input;
  const contact = transcript.contactId ? await profiles.getContact(transcript.contactId) : undefined;
  const facts = contact ? await profiles.listFacts(contact.id, MAX_FACTS_IN_CONTEXT) : [];
  return {
    transcript,
    facts,
    goal: input.goal ?? "reply",
    style: input.style ?? "steady",
    ...(contact ? { contact } : {}),
    ...(input.userNote ? { userNote: input.userNote } : {}),
    ...withSignal(input.signal),
  };
}

export async function runFastPath(deps: FastPathDeps, input: FastPathInput): Promise<FastPathResult> {
  const { transcript } = input;
  if (requiresReview(transcript)) return { status: "needs_review", transcript };
  if (transcript.messages.length === 0) return { status: "empty" };

  const context = await buildContext(deps.profiles, input);

  const verdict = deps.gate.check(context);
  deps.diagnostics?.emit({ step: "gate", data: { kind: verdict.kind } });
  if (verdict.kind !== "pass") return { status: "halted", verdict };

  throwIfAborted(input.signal);
  const progress = input.onProgress;
  const retry = { signal: input.signal, diagnostics: deps.diagnostics };
  const judgement = await timed(deps, "judge", () =>
    retryOnBadOutput(
      "judge",
      () => deps.judge.judge(context, progress ? { onPartial: (partial) => report(input, { stage: "judging", partial }) } : undefined),
      retry,
    ),
  );
  throwIfAborted(input.signal);
  report(input, { stage: "judged", judgement });
  const drafts = await timed(deps, "draft", () =>
    retryOnBadOutput(
      "draft",
      () =>
        deps.drafter.draft(
          context,
          judgement,
          progress ? { onPartial: (partial) => report(input, { stage: "drafting", judgement, partial }) } : undefined,
        ),
      retry,
    ),
  );
  throwIfAborted(input.signal);
  if (drafts.length > 0) report(input, { stage: "drafted", judgement, drafts });
  const checked: CheckResult =
    drafts.length === 0
      ? { status: "skipped", candidates: [] }
      : await timed(deps, "check", () => deps.checker.check(context, judgement, drafts));
  const candidates = checked.candidates;
  throwIfAborted(input.signal);

  deps.diagnostics?.emit({
    step: "fast_done",
    data: { candidates: candidates.length, blocked: candidates.filter((c) => c.blocked).length, check: checked.status },
  });
  return { status: "ok", judgement, candidates, check: checked.status };
}

function report(input: FastPathInput, progress: FastPathProgress): void {
  // 取消之后晚到的半成品不再上报。
  if (input.signal?.aborted) return;
  safeNotify(input.onProgress, progress);
}

async function timed<T>(deps: { diagnostics?: Diagnostics }, step: string, run: () => Promise<T>): Promise<T> {
  const started = performance.now();
  try {
    return await run();
  } finally {
    deps.diagnostics?.emit({ step, ms: Math.round(performance.now() - started) });
  }
}
