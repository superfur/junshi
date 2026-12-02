import { useEffect, useState } from "react";
import type { ContactProfile, MemoryFact } from "@junshi/engine";
import type { AppCtx } from "../App.tsx";
import { profiles } from "../lib/engine.ts";
import { browserClock, newId } from "../lib/storage.ts";
import { Card, ErrorBox, Field } from "../ui.tsx";

type Form = { name: string; relationship: string; stage: string; goal: string; notes: string };
const EMPTY: Form = { name: "", relationship: "", stage: "", goal: "", notes: "" };

function toForm(c: ContactProfile): Form {
  return { name: c.name, relationship: c.relationship ?? "", stage: c.stage ?? "", goal: c.goal ?? "", notes: c.notes ?? "" };
}

function toProfile(id: string, form: Form): ContactProfile {
  const profile: ContactProfile = { id, name: form.name.trim() };
  for (const key of ["relationship", "stage", "goal", "notes"] as const) {
    const value = form[key].trim();
    if (value) profile[key] = value;
  }
  return profile;
}

export function ContactsPage({ ctx }: { ctx: AppCtx }) {
  const [editing, setEditing] = useState<string | null>(null); // "new" 或对象 id
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  return (
    <>
      <h1>对象档案</h1>
      <p className="muted">档案和记忆只存在这台设备上。</p>
      {error != null && <ErrorBox error={error} />}

      {editing === "new" ? (
        <ContactForm
          initial={EMPTY}
          onCancel={() => setEditing(null)}
          onSave={async (form) => {
            try {
              await profiles.saveContact(toProfile(newId("c"), form));
              await ctx.reloadContacts();
              setEditing(null);
            } catch (e) {
              setError(e);
            }
          }}
        />
      ) : (
        <div className="actions">
          <button className="btn btn-primary" onClick={() => setEditing("new")}>
            新建对象
          </button>
        </div>
      )}

      {ctx.contacts.length === 0 && editing !== "new" && <p className="muted">还没有档案。</p>}

      {ctx.contacts.map((c) =>
        editing === c.id ? (
          <ContactForm
            key={c.id}
            initial={toForm(c)}
            onCancel={() => setEditing(null)}
            onSave={async (form) => {
              try {
                await profiles.saveContact(toProfile(c.id, form));
                await ctx.reloadContacts();
                setEditing(null);
              } catch (e) {
                setError(e);
              }
            }}
          />
        ) : (
          <Card key={c.id}>
            <div className="contact-head">
              <div>
                <h3>{c.name}</h3>
                {c.relationship && <span className="muted small">{c.relationship}</span>}
              </div>
              <span className="row-actions">
                <button className="btn btn-small" onClick={() => setOpen(open === c.id ? null : c.id)}>
                  {open === c.id ? "收起" : "详情"}
                </button>
                <button className="btn btn-small" onClick={() => setEditing(c.id)}>
                  编辑
                </button>
                <button
                  className="btn btn-small btn-danger"
                  onClick={async () => {
                    if (!confirm(`删除「${c.name}」和它的全部记忆？删除后无法恢复。`)) return;
                    await profiles.deleteContact(c.id);
                    if (ctx.contactId === c.id) ctx.setContactId("");
                    await ctx.reloadContacts();
                  }}
                >
                  删除
                </button>
              </span>
            </div>
            {open === c.id && <ContactDetail contact={c} onError={setError} />}
          </Card>
        ),
      )}
    </>
  );
}

function ContactForm({ initial, onSave, onCancel }: { initial: Form; onSave: (form: Form) => void; onCancel: () => void }) {
  const [form, setForm] = useState(initial);
  const set = (key: keyof Form) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });
  return (
    <Card>
      <Field label="代号或昵称">
        <input value={form.name} onChange={set("name")} placeholder="比如：小A" />
      </Field>
      <div className="grid2">
        <Field label="关系">
          <input value={form.relationship} onChange={set("relationship")} placeholder="同事 / 暧昧对象…" />
        </Field>
        <Field label="阶段">
          <input value={form.stage} onChange={set("stage")} placeholder="刚认识 / 约过两次…" />
        </Field>
      </div>
      <Field label="长期目标">
        <input value={form.goal} onChange={set("goal")} />
      </Field>
      <Field label="补充背景">
        <textarea rows={3} value={form.notes} onChange={set("notes")} />
      </Field>
      <div className="actions">
        <button className="btn btn-primary" disabled={!form.name.trim()} onClick={() => onSave(form)}>
          保存
        </button>
        <button className="btn" onClick={onCancel}>
          取消
        </button>
      </div>
    </Card>
  );
}

function ContactDetail({ contact, onError }: { contact: ContactProfile; onError: (e: unknown) => void }) {
  const [facts, setFacts] = useState<MemoryFact[] | null>(null);
  const [draft, setDraft] = useState("");

  const load = async () => setFacts(await profiles.listFacts(contact.id));
  useEffect(() => {
    void load();
  }, [contact.id]);

  return (
    <div className="detail">
      {contact.stage && <p className="small">阶段：{contact.stage}</p>}
      {contact.goal && <p className="small">目标：{contact.goal}</p>}
      {contact.notes && <p className="small prewrap">背景：{contact.notes}</p>}
      <h4>记忆</h4>
      {facts === null ? (
        <p className="muted small">读取中…</p>
      ) : facts.length === 0 ? (
        <p className="muted small">还没有记忆。</p>
      ) : (
        <ul className="facts">
          {facts.map((f) => (
            <li key={f.id}>
              <span className="prewrap">{f.text}</span>
              <span className="muted small">{f.origin === "user_stated" ? "你记的" : "咨询中提炼"} · {f.at.slice(0, 10)}</span>
              <button
                className="btn-icon"
                aria-label="删除这条记忆"
                onClick={async () => {
                  if (!confirm("删除这条记忆？")) return;
                  await profiles.deleteFact(f.id);
                  await load();
                }}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="inline-form">
        <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="手动加一条，比如：她周三固定加班" />
        <button
          className="btn btn-small"
          disabled={!draft.trim()}
          onClick={async () => {
            try {
              await profiles.addFact({ contactId: contact.id, text: draft.trim(), origin: "user_stated", at: browserClock.now() });
              setDraft("");
              await load();
            } catch (e) {
              onError(e);
            }
          }}
        >
          添加
        </button>
      </div>
    </div>
  );
}
