/** 通用小组件。所有文字都按纯文本渲染（React 默认转义），不解析 HTML 或 Markdown。 */
import { useState, type ReactNode } from "react";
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
