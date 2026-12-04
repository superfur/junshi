/** 通用小组件。所有文字都按纯文本渲染（React 默认转义），不解析 HTML 或 Markdown。 */
import { useState, type ReactNode } from "react";
import { desktop } from "./lib/desktop.ts";
import { humanizeError } from "./lib/errors.ts";

export function Card({ children, tone }: { children: ReactNode; tone?: "warn" | "muted" | "danger" }) {
  return <section className={`card${tone ? ` card-${tone}` : ""}`}>{children}</section>;
}

export function ErrorBox({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const human = humanizeError(error);
  return (
    <div className="error" role="alert">
      <p className="error-title">{human.title}</p>
      {human.detail && <p className="error-detail">{human.detail}</p>}
      {onRetry && human.retryable && (
        <button className="btn btn-small" onClick={onRetry}>
          重试
        </button>
      )}
    </div>
  );
}

export function TextList({ title, items, empty }: { title: string; items: string[]; empty?: string }) {
  if (items.length === 0 && !empty) return null;
  return (
    <div className="textlist">
      <h4>{title}</h4>
      {items.length === 0 ? (
        <p className="muted">{empty}</p>
      ) : (
        <ul>
          {items.map((item, i) => (
            <li key={i}>{item}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // 回退：老浏览器或非安全上下文。
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

export function CopyButton({ text }: { text: string }) {
  const [state, setState] = useState<"idle" | "done" | "fail">("idle");
  return (
    <button
      className="btn btn-small btn-primary"
      onClick={async () => {
        setState((await copyText(text)) ? "done" : "fail");
        setTimeout(() => setState("idle"), 1600);
      }}
    >
      {state === "done" ? "已复制" : state === "fail" ? "复制失败" : "复制"}
    </button>
  );
}

/**
 * 桌面端独有：把文字填进最近截取的聊天窗口的输入框（不发送）。
 * 填不进去时桌面端已把文字复制好，这里显示原因。
 */
export function FillButton({ text }: { text: string }) {
  const [state, setState] = useState<{ kind: "idle" | "busy" | "done" } | { kind: "copied"; message: string }>({ kind: "idle" });
  if (!desktop) return null;
  const bridge = desktop;
  return (
    <>
      <button
        className="btn btn-small"
        disabled={state.kind === "busy"}
        title="填进聊天输入框，不会发送"
        onClick={async () => {
          setState({ kind: "busy" });
          try {
            const result = await bridge.fillReply(text);
            if (result.status === "filled") {
              setState({ kind: "done" });
              setTimeout(() => setState({ kind: "idle" }), 1600);
            } else {
              setState({ kind: "copied", message: result.message });
            }
          } catch (error) {
            setState({ kind: "copied", message: `填入失败：${error instanceof Error ? error.message : String(error)}` });
          }
        }}
      >
        {state.kind === "done" ? "已填入" : state.kind === "busy" ? "填入中…" : "填入"}
      </button>
      {state.kind === "copied" && (
        <p className="small problem fill-note" role="status">
          {state.message}
        </p>
      )}
    </>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string | undefined; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T | null;
  options: Array<{ id: T; label: string }>;
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          role="radio"
          aria-checked={value === option.id}
          className={value === option.id ? "on" : ""}
          onClick={() => onChange(option.id)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Spinner({ text }: { text: string }) {
  return (
    <p className="spinner" role="status">
      <span className="dot" aria-hidden />
      {text}
    </p>
  );
}
