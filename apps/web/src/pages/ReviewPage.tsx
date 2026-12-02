import type { ChatMessage, Side, Transcript } from "@junshi/engine";
import { listStyles } from "@junshi/engine";
import type { AppCtx } from "../App.tsx";
import { GOALS } from "../lib/labels.ts";
import { draftId, type DraftMessage } from "../lib/parse.ts";
import { Field, Segmented } from "../ui.tsx";

const STYLES = listStyles();
const SIDES: Array<{ id: Side; label: string }> = [
  { id: "me", label: "我" },
  { id: "other", label: "对方" },
];

export function ReviewPage({ ctx }: { ctx: AppCtx }) {
  const draft = ctx.draft;
  if (!draft) {
    return (
      <>
        <h1>核对</h1>
        <div className="notice">
          <p>还没有要核对的对话。</p>
          <button className="btn btn-small" onClick={() => ctx.go("input")}>
            去输入
          </button>
        </div>
      </>
    );
  }

  const messages = draft.messages;
  const update = (next: DraftMessage[]) => {
    ctx.setDraft({ ...draft, messages: next });
    // 改过草稿，之前确认的对话就作废。
    ctx.setTranscript(null);
  };
  const patch = (id: string, change: Partial<DraftMessage>) =>
    update(messages.map((m) => (m.id === id ? { ...m, ...change } : m)));

  const unlabeled = messages.filter((m) => m.side === null).length;
  const blank = messages.filter((m) => !m.text.trim()).length;
  const ready = messages.length > 0 && unlabeled === 0 && blank === 0;

  function confirm(): Transcript {
    const confirmed: ChatMessage[] = messages.map((m) => ({ side: m.side as Side, text: m.text.trim() }));
    const contact = ctx.contacts.find((c) => c.id === ctx.contactId);
    const transcript: Transcript = {
      source: draft!.source,
      // 用户在这一页逐条看过原文和说话人，才置为已核对。
      confirmed: true,
      messages: confirmed,
      ...(contact ? { contactId: contact.id, title: contact.name } : {}),
    };
    ctx.setTranscript(transcript);
    return transcript;
  }

  return (
    <>
      <h1>核对</h1>
      <p className="muted">
        {draft.source === "ocr" ? "截图识别可能出错，" : ""}逐条确认原文和说话人。{unlabeled > 0 && <strong className="warn-text">还有 {unlabeled} 条没标说话人。</strong>}
      </p>

      <ol className="review-list">
        {messages.map((m, i) => (
          <li key={m.id} className={`review-item side-${m.side ?? "none"}`}>
            <div className="review-head">
              <span className="index">{i + 1}</span>
              <Segmented label={`第 ${i + 1} 条的说话人`} value={m.side} options={SIDES} onChange={(side) => patch(m.id, { side })} />
              {m.side === null && <span className="tag tag-warn">未标注</span>}
              <button
                className="btn-icon"
                aria-label={`删除第 ${i + 1} 条`}
                onClick={() => update(messages.filter((x) => x.id !== m.id))}
              >
                ×
              </button>
            </div>
            <textarea
              aria-label={`第 ${i + 1} 条原文`}
              rows={Math.min(5, Math.max(1, Math.ceil(m.text.length / 22)))}
              value={m.text}
              onChange={(e) => patch(m.id, { text: e.target.value })}
            />
          </li>
        ))}
      </ol>
      <button className="btn btn-small" onClick={() => update([...messages, { id: draftId(), side: null, text: "" }])}>
        + 加一条
      </button>

      <h2>这轮想要</h2>
      <div className="grid2">
        <Field label="目标">
          <select
            value={ctx.options.goal}
            onChange={(e) => ctx.setOptions({ ...ctx.options, goal: e.target.value as typeof ctx.options.goal })}
          >
            {GOALS.map((g) => (
              <option key={g.id} value={g.id}>
                {g.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="口吻">
          <select value={ctx.options.style} onChange={(e) => ctx.setOptions({ ...ctx.options, style: e.target.value })}>
            {STYLES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field label="补充（可选）">
        <input
          value={ctx.options.userNote}
          onChange={(e) => ctx.setOptions({ ...ctx.options, userNote: e.target.value })}
          placeholder="比如：我其实不太想去"
        />
      </Field>

      {!ready && messages.length > 0 && (
        <p className="problem">{unlabeled > 0 ? "每条都要标上说话人。" : "有空白的消息，填上或删掉。"}</p>
      )}
      <div className="actions">
        <button
          className="btn btn-primary"
          disabled={!ready}
          onClick={() => {
            ctx.startFastPath(confirm());
          }}
        >
          确认并分析
        </button>
        <button
          className="btn"
          disabled={!ready}
          onClick={() => {
            confirm();
            ctx.go("advisor");
          }}
        >
          确认并问军师
        </button>
      </div>
    </>
  );
}
