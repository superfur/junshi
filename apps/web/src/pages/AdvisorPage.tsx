import { useCallback, useEffect, useRef, useState } from "react";
import {
  isAborted,
  runSlowPath,
  type AdvisorReply,
  type AdvisorTurn,
  type FastPathInput,
  type GateVerdict,
  type MemoryFact,
  type PartialAdvisorReply,
  type SlowPathProgress,
  type Transcript,
} from "@junshi/engine";
import { NeedsSetup, type AppCtx } from "../App.tsx";
import { DOC_TITLES, profiles, slowDeps, store } from "../lib/engine.ts";
import { Card, ErrorBox, Field, Spinner, TextList } from "../ui.tsx";
import { CandidateCard, DraftCard, Halted } from "./ResultPage.tsx";

/** 咨询会话（ARCHITECTURE“数据”表里的 session: 前缀）。 */
type SessionEntry =
  | { role: "user"; text: string; halted?: boolean }
  | { role: "advisor"; reply: AdvisorReply }
  | { role: "halted"; verdict: Exclude<GateVerdict, { kind: "pass" }> };

type Proposal = { fact: Omit<MemoryFact, "id">; state: "pending" | "saving" | "saved" | "skipped" };

const sessionKey = (contactId: string) => `session:${contactId || "general"}`;

/** 发给引擎的历史：被拦下的那轮不算。 */
function toHistory(entries: SessionEntry[]): AdvisorTurn[] {
  const turns: AdvisorTurn[] = [];
  for (const e of entries) {
    if (e.role === "user" && !e.halted) turns.push({ role: "user", text: e.text });
    if (e.role === "advisor") {
      turns.push({ role: "advisor", text: [e.reply.support, e.reply.advice, e.reply.action].filter(Boolean).join("\n") });
    }
  }
  return turns;
}

export function AdvisorPage({ ctx }: { ctx: AppCtx }) {
  const { contactId, transcript } = ctx;
  const [entries, setEntries] = useState<SessionEntry[]>([]);
  const [message, setMessage] = useState("");
  const [withMaterial, setWithMaterial] = useState(true);
  // 勾上表示这轮明确要话术；不勾时交给军师判断。
  const [wantScripts, setWantScripts] = useState(false);
  const [busy, setBusy] = useState(false);
  // 本轮进行中：用户这句话，以及军师回答的半成品或定稿（定稿后可能还在提炼记忆）。
  const [pending, setPending] = useState<string | null>(null);
  const [live, setLive] = useState<SlowPathProgress | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [facts, setFacts] = useState<MemoryFact[]>([]);
  const token = useRef(0);
  const abort = useRef<AbortController | null>(null);

  const loadFacts = useCallback(async () => {
    setFacts(contactId ? await profiles.listFacts(contactId) : []);
  }, [contactId]);

  useEffect(() => {
    let alive = true;
    void store.get<SessionEntry[]>(sessionKey(contactId)).then((saved) => alive && setEntries(saved ?? []));
    setProposals([]);
    void loadFacts();
    return () => {
      alive = false;
    };
  }, [contactId, loadFacts]);

  const persist = async (next: SessionEntry[]) => {
    setEntries(next);
    try {
      await store.set(sessionKey(contactId), next);
    } catch (e) {
      setError(e);
    }
  };

  function buildMaterial(): FastPathInput | undefined {
    // 只有确实带上对话时才算材料；只选了对象时改用 contactId 传给慢路。
    const base: Transcript | null = transcript && withMaterial ? transcript : null;
    if (!base) return undefined;
    const { contactId: _old, ...rest } = base;
    const withContact: Transcript = contactId ? { ...rest, contactId } : rest;
    return {
      transcript: withContact,
      goal: ctx.options.goal,
      style: ctx.options.style,
      ...(ctx.options.userNote.trim() ? { userNote: ctx.options.userNote.trim() } : {}),
    };
  }

  async function send() {
    const text = message.trim();
    if (!text || !ctx.gateway || busy) return;
    setError(null);
    setBusy(true);
    setPending(text);
    setLive(null);
    const mine = ++token.current;
    const controller = new AbortController();
    abort.current = controller;
    const material = buildMaterial();
    try {
      const result = await runSlowPath(slowDeps(ctx.gateway), {
        history: toHistory(entries),
        message: text,
        ...(material ? { material } : {}),
        ...(contactId ? { contactId } : {}),
        ...(wantScripts ? { wantScripts: true } : {}),
        signal: controller.signal,
        onProgress: (p) => mine === token.current && setLive(p),
      });
      if (mine !== token.current) return;
      if (result.status === "needs_review") {
        ctx.go("review");
        return;
      }
      setMessage("");
      if (result.status === "halted") {
        await persist([...entries, { role: "user", text, halted: true }, { role: "halted", verdict: result.verdict }]);
        setProposals([]);
        return;
      }
      await persist([...entries, { role: "user", text }, { role: "advisor", reply: result.reply }]);
      setProposals(result.proposedFacts.map((fact) => ({ fact, state: "pending" })));
    } catch (e) {
      // 用户主动取消不算出错，不显示报错。
      if (mine === token.current && !isAborted(e, controller.signal)) setError(e);
    } finally {
      if (mine === token.current) {
        setBusy(false);
        setPending(null);
        setLive(null);
      }
    }
  }

  function cancel() {
    token.current++;
    abort.current?.abort();
    abort.current = null;
    setBusy(false);
    setPending(null);
    setLive(null);
  }

  async function accept(index: number) {
    const proposal = proposals[index];
    if (!proposal || proposal.state !== "pending") return;
    const mark = (state: Proposal["state"]) =>
      setProposals((list) => list.map((p, i) => (i === index ? { ...p, state } : p)));
    mark("saving");
    try {
      // 只有用户逐条点“记住”才写入。
      await profiles.addFact(proposal.fact);
      mark("saved");
      await loadFacts();
    } catch (e) {
      mark("pending");
      setError(e);
    }
  }

  const factText = new Map(facts.map((f) => [f.id, f.text]));
  const contact = ctx.contacts.find((c) => c.id === contactId);

  return (
    <>
      <h1>问军师</h1>
      {!ctx.gateway && <NeedsSetup ctx={ctx} />}

      <div className="grid2">
        <Field label="对象">
          <select value={contactId} onChange={(e) => ctx.setContactId(e.target.value)}>
            <option value="">不关联档案</option>
            {ctx.contacts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        {transcript && (
          <label className="check">
            <input type="checkbox" checked={withMaterial} onChange={(e) => setWithMaterial(e.target.checked)} />
            带上已确认的对话（{transcript.messages.length} 条）
          </label>
        )}
        <label className="check">
          <input type="checkbox" checked={wantScripts} onChange={(e) => setWantScripts(e.target.checked)} />
          这轮要能直接发的话术
        </label>
      </div>

      <div className="thread">
        {entries.length === 0 && <p className="muted">把你的困惑直接说出来。{contact ? `会参考「${contact.name}」的档案和记忆。` : ""}</p>}
        {entries.map((e, i) =>
          e.role === "user" ? (
            <div key={i} className="bubble bubble-me prewrap">
              {e.text}
            </div>
          ) : e.role === "halted" ? (
            <Halted key={i} verdict={e.verdict} />
          ) : (
            <ReplyCard key={i} reply={e.reply} factText={factText} />
          ),
        )}
        {busy && pending && <div className="bubble bubble-me prewrap">{pending}</div>}
        {busy && live?.stage === "advising" && <PartialReplyCard reply={live.partial} />}
        {busy && live?.stage === "advised" && <ReplyCard reply={live.reply} factText={factText} />}
      </div>

      {proposals.length > 0 && contactId && (
        <Card>
          <h3>要记住这些吗？</h3>
          <p className="muted small">记住后会作为「{contact?.name ?? "该对象"}」的背景，用在以后的分析里。</p>
          <ul className="proposals">
            {proposals.map((p, i) => (
              <li key={i}>
                <span className="prewrap">{p.fact.text}</span>
                {p.state === "pending" && (
                  <span className="row-actions">
                    <button className="btn btn-small btn-primary" onClick={() => accept(i)}>
                      记住
                    </button>
                    <button
                      className="btn btn-small"
                      onClick={() => setProposals((list) => list.map((x, j) => (j === i ? { ...x, state: "skipped" } : x)))}
                    >
                      不用
                    </button>
                  </span>
                )}
                {p.state === "saving" && <span className="muted small">保存中…</span>}
                {p.state === "saved" && <span className="tag tag-ok">已记住</span>}
                {p.state === "skipped" && <span className="muted small">已忽略</span>}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {error != null && <ErrorBox error={error} onRetry={send} />}
      {busy && (
        <div className="actions">
          <Spinner text={live?.stage === "advised" ? "在整理值得记住的内容…" : live ? "军师在写…" : "军师在想…"} />
          <button className="btn" onClick={cancel}>
            取消
          </button>
        </div>
      )}

      <div className="composer">
        <textarea
          rows={2}
          aria-label="你想问军师的话"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="比如：她这样回是什么意思？我该怎么接？"
        />
        <div className="actions">
          <button className="btn btn-primary" disabled={!ctx.gateway || busy || !message.trim()} onClick={send}>
            发送
          </button>
          {entries.length > 0 && (
            <button
              className="btn"
              disabled={busy}
              onClick={() => {
                if (confirm("清空这次咨询的记录？")) {
                  setProposals([]);
                  void store.delete(sessionKey(contactId)).then(() => setEntries([]));
                }
              }}
            >
              新的咨询
            </button>
          )}
        </div>
      </div>
    </>
  );
}

/** 生成中的回答：有什么显示什么，话术在定稿前不给复制。 */
function PartialReplyCard({ reply }: { reply: PartialAdvisorReply }) {
  return (
    <Card>
      {reply.support && <p className="prewrap">{reply.support}</p>}
      {reply.facts && <TextList title="事实" items={reply.facts} />}
      {reply.hypotheses && <TextList title="推测" items={reply.hypotheses} />}
      {reply.unknowns && <TextList title="未知" items={reply.unknowns} />}
      {reply.advice && (
        <div className="kv">
          <span>建议</span>
          <p className="prewrap">{reply.advice}</p>
        </div>
      )}
      {reply.action && (
        <div className="kv">
          <span>现在做</span>
          <p className="prewrap">{reply.action}</p>
        </div>
      )}
      {reply.scripts && reply.scripts.length > 0 && (
        <div className="scripts">
          <h4>可以这样说（生成中，写完才能复制）</h4>
          {reply.scripts.map((s, i) => (
            <DraftCard key={i} candidate={s} />
          ))}
        </div>
      )}
    </Card>
  );
}

function ReplyCard({ reply, factText }: { reply: AdvisorReply; factText: Map<string, string> }) {
  return (
    <Card>
      <p className="prewrap">{reply.support}</p>
      <TextList title="事实" items={reply.facts} />
      <TextList title="推测" items={reply.hypotheses} />
      <TextList title="未知" items={reply.unknowns} />
      <div className="kv">
        <span>建议</span>
        <p className="prewrap">{reply.advice}</p>
      </div>
      <div className="kv">
        <span>现在做</span>
        <p className="prewrap">{reply.action}</p>
      </div>
      {reply.scripts.length > 0 && (
        <div className="scripts">
          <h4>可以这样说</h4>
          {reply.scripts.map((s, i) => (
            <CandidateCard key={i} candidate={s} />
          ))}
        </div>
      )}
      {(reply.sources.length > 0 || reply.memoryUsed.length > 0) && (
        <div className="refs small">
          {reply.sources.length > 0 && (
            <p>
              <strong>参考资料</strong> {reply.sources.map((id) => DOC_TITLES.get(id) ?? id).join("、")}
            </p>
          )}
          {reply.memoryUsed.length > 0 && (
            <p>
              <strong>用到的记忆</strong> {reply.memoryUsed.map((id) => factText.get(id) ?? "（已删除）").join("；")}
            </p>
          )}
        </div>
      )}
    </Card>
  );
}

