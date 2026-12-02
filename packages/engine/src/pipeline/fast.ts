/**
 * 快路：点一下 → 几秒内出判断和候选回复。
 *
 *   核对 → 安全闸 → 判断 → 起草 → 检查排序
 *
 * 这个文件是架构主干，只做编排，不含任何提示词或业务规则。
 */
import type { GoalId, StyleId, Transcript } from "../contracts/chat.ts";
import type {
  AnalysisContext,
  CheckedCandidate,
  Checker,
  Drafter,
  GateVerdict,
  Judge,
  Judgement,
  ProfileStore,
  SafetyGate,
} from "../contracts/modules.ts";
import type { Diagnostics } from "../contracts/ports.ts";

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
}

export type FastPathResult =
  /** 识别来的对话还没经用户核对，界面应先展示核对页。 */
  | { status: "needs_review"; transcript: Transcript }
  /** 没有可分析的内容。 */
  | { status: "empty" }
  /** 安全闸拦下，没有调用任何模型。 */
  | { status: "halted"; verdict: Exclude<GateVerdict, { kind: "pass" }> }
  | { status: "ok"; judgement: Judgement; candidates: CheckedCandidate[] };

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

  const judgement = await timed(deps, "judge", () => deps.judge.judge(context));
  const drafts = await timed(deps, "draft", () => deps.drafter.draft(context, judgement));
  const candidates =
    drafts.length === 0 ? [] : await timed(deps, "check", () => deps.checker.check(context, judgement, drafts));

  deps.diagnostics?.emit({
    step: "fast_done",
    data: { candidates: candidates.length, blocked: candidates.filter((c) => c.blocked).length },
  });
  return { status: "ok", judgement, candidates };
}

async function timed<T>(deps: { diagnostics?: Diagnostics }, step: string, run: () => Promise<T>): Promise<T> {
  const started = performance.now();
  try {
    return await run();
  } finally {
    deps.diagnostics?.emit({ step, ms: Math.round(performance.now() - started) });
  }
}
