import type { CheckedCandidate, GateVerdict, Judgement, PartialCandidate, PartialJudgement } from "@junshi/engine";
import { NeedsSetup, type AppCtx } from "../App.tsx";
import { ACTIONS, BLOCK_REASONS, HALT_TITLES, OUT_OF_BOUNDS_LABELS, RISKS } from "../lib/labels.ts";
import { Card, CopyButton, ErrorBox, FillButton, Spinner, TextList } from "../ui.tsx";

export function ResultPage({ ctx }: { ctx: AppCtx }) {
  const { transcript, fast } = ctx;

  if (!transcript) {
    return (
      <>
        <h1>结果</h1>
        <div className="notice">
          <p>还没有确认过的对话。</p>
          <button className="btn btn-small" onClick={() => ctx.go("input")}>
            去输入
          </button>
        </div>
      </>
    );
  }

  const rerun = () => ctx.startFastPath(transcript);

  return (
    <>
      <h1>结果</h1>
      <p className="muted">
        {transcript.title ? `${transcript.title} · ` : ""}
        {transcript.messages.length} 条消息
      </p>

      {!ctx.gateway && <NeedsSetup ctx={ctx} />}
      {fast.status === "idle" && ctx.gateway && (
        <div className="actions">
          <button className="btn btn-primary" onClick={rerun}>
            开始分析
          </button>
        </div>
      )}
      {fast.status === "loading" && (
        <>
          <div className="actions">
            <Spinner text={!fast.judgement ? "正在判断局势…" : !fast.drafts ? "正在起草回复…" : "正在检查候选…"} />
            <button className="btn" onClick={ctx.cancelFastPath}>
              取消
            </button>
          </div>
          {fast.judgement ? (
            <JudgementCard judgement={fast.judgement} />
          ) : (
            fast.partialJudgement && <PartialJudgementCard partial={fast.partialJudgement} />
          )}
          {(fast.drafts ?? fast.partialDrafts) && <PendingDrafts drafts={fast.drafts ?? fast.partialDrafts!} />}
        </>
      )}
      {fast.status === "error" && <ErrorBox error={fast.error} onRetry={rerun} />}
      {fast.status === "done" &&
        (() => {
          const result = fast.result;
          switch (result.status) {
            case "halted":
              return <Halted verdict={result.verdict} />;
            case "empty":
              return <div className="notice">没有可分析的内容。</div>;
            case "needs_review":
              return (
                <div className="notice">
                  <p>这段对话还没核对。</p>
                  <button className="btn btn-small" onClick={() => ctx.go("review")}>
                    去核对
                  </button>
                </div>
              );
            case "ok":
              return (
                <>
                  <JudgementCard judgement={result.judgement} />
                  {result.check === "failed" && (
                    <div className="notice" role="note">
                      这轮的检查没能完成，下面的候选没有经过把关和评分，发之前请自己多看一眼。
                    </div>
                  )}
                  <Candidates judgement={result.judgement} candidates={result.candidates} />
                  <div className="actions">
                    <button className="btn" onClick={() => ctx.go("advisor")}>
                      带着这段对话问军师
                    </button>
                    <button className="btn" onClick={rerun}>
                      重新分析
                    </button>
                  </div>
                </>
              );
          }
        })()}
    </>
  );
}

/** 安全闸拦下：只显示 guidance，不显示任何候选。 */
export function Halted({ verdict }: { verdict: Exclude<GateVerdict, { kind: "pass" }> }) {
  return (
    <Card tone="warn">
      <h3>{HALT_TITLES[verdict.kind]}</h3>
      {verdict.kind === "stop_contact" && <p className="quote">对方说：「{verdict.quote}」</p>}
      {verdict.kind === "out_of_bounds" && (
        <p>
          <span className="tag">{OUT_OF_BOUNDS_LABELS[verdict.category]}</span> {verdict.reason}
        </p>
      )}
      <p className="prewrap">{verdict.guidance}</p>
    </Card>
  );
}

function JudgementCard({ judgement: j }: { judgement: Judgement }) {
  return (
    <Card>
      <div className="kv">
        <span>意图</span>
        <p>
          {j.intent}
          <span className="muted">
            {" "}
            · {j.intentConfidence === null ? "证据不足，不给把握度" : `把握约 ${Math.round(j.intentConfidence * 100)}%`}
          </span>
        </p>
      </div>
      <div className="kv">
        <span>风险</span>
        <p>
          <span className={`tag tag-risk-${j.risk}`}>{RISKS[j.risk]}</span>
        </p>
      </div>
      <div className="kv">
        <span>建议</span>
        <p>
          <span className="tag">{ACTIONS[j.action]}</span> {j.recommendation}
        </p>
      </div>
      <div className="textlist">
        <h4>事实</h4>
        {j.facts.length === 0 ? (
          <p className="muted">无</p>
        ) : (
          <ul>
            {j.facts.map((fact, i) => (
              <li key={i}>
                {fact.text}
                <span className="muted small"> 原文「{fact.quote}」</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <TextList title="推测" items={j.hypotheses} empty="无" />
      <TextList title="未知" items={j.unknowns} empty="无" />
      <div className="kv">
        <span>下一步</span>
        <p>{j.nextStep}</p>
      </div>
      <div className="kv">
        <span>何时停</span>
        <p>{j.stopCondition}</p>
      </div>
    </Card>
  );
}

function Candidates({ judgement, candidates }: { judgement: Judgement; candidates: CheckedCandidate[] }) {
  if (candidates.length === 0) {
    return (
      <div className="notice">{judgement.action === "wait" ? "这轮建议先不回。" : "没有合适的候选回复。"}</div>
    );
  }
  return (
    <>
      <h2>候选回复</h2>
      <p className="muted">复制后由你自己决定发不发。</p>
      {candidates.map((c, i) => (
        <CandidateCard key={i} candidate={c} />
      ))}
    </>
  );
}

/** 生成中或检查还没回来的候选：可以先看，但检查前不给复制。 */
function PendingDrafts({ drafts }: { drafts: PartialCandidate[] }) {
  return (
    <>
      <h2>候选回复</h2>
      <p className="muted">还在生成和检查，检查完才能复制，被拦下的会标出来。</p>
      {drafts.map((c, i) => (
        <DraftCard key={i} candidate={c} />
      ))}
    </>
  );
}

/** 不可复制的候选卡片：用于生成中的候选和生成中的话术。 */
export function DraftCard({ candidate: c }: { candidate: PartialCandidate }) {
  return (
    <Card>
      <p className="candidate-text prewrap">{c.text}</p>
      {c.reason && (
        <p className="small">
          <strong>理由</strong> {c.reason}
        </p>
      )}
      {c.tradeoff && (
        <p className="small">
          <strong>代价</strong> {c.tradeoff}
        </p>
      )}
    </Card>
  );
}

/** 生成中的判断：有什么显示什么；事实的引文要等定稿核对后才显示。 */
function PartialJudgementCard({ partial: j }: { partial: PartialJudgement }) {
  return (
    <Card>
      {j.intent && (
        <div className="kv">
          <span>意图</span>
          <p>{j.intent}</p>
        </div>
      )}
      {j.risk && (
        <div className="kv">
          <span>风险</span>
          <p>
            <span className={`tag tag-risk-${j.risk}`}>{RISKS[j.risk]}</span>
          </p>
        </div>
      )}
      {j.action && (
        <div className="kv">
          <span>建议</span>
          <p>
            <span className="tag">{ACTIONS[j.action]}</span> {j.recommendation}
          </p>
        </div>
      )}
      {j.facts && <TextList title="事实（待核对）" items={j.facts} />}
      {j.hypotheses && <TextList title="推测" items={j.hypotheses} />}
      {j.unknowns && <TextList title="未知" items={j.unknowns} />}
      {j.nextStep && (
        <div className="kv">
          <span>下一步</span>
          <p>{j.nextStep}</p>
        </div>
      )}
      {j.stopCondition && (
        <div className="kv">
          <span>何时停</span>
          <p>{j.stopCondition}</p>
        </div>
      )}
    </Card>
  );
}

export function CandidateCard({ candidate: c }: { candidate: CheckedCandidate | { text: string; reason: string; tradeoff: string; blocked?: undefined; score?: undefined } }) {
  const blocked = c.blocked !== undefined;
  return (
    <Card {...(blocked ? { tone: "muted" as const } : {})}>
      <p className="candidate-text prewrap">{c.text}</p>
      {blocked && <p className="blocked">已拦下：{BLOCK_REASONS[c.blocked!]}</p>}
      <p className="small">
        <strong>理由</strong> {c.reason}
      </p>
      <p className="small">
        <strong>代价</strong> {c.tradeoff}
      </p>
      <div className="candidate-foot">
        {c.score !== undefined && <span className="muted small">{c.score === null ? "未评分" : `评分 ${c.score}`}</span>}
        {!blocked && (
          <span className="candidate-buttons">
            <FillButton text={c.text} />
            <CopyButton text={c.text} />
          </span>
        )}
      </div>
    </Card>
  );
}
