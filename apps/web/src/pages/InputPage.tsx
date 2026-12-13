import { useState } from "react";
import type { ModelImage } from "@junshi/engine";
import { NeedsSetup, type AppCtx } from "../App.tsx";
import { parsePaste } from "../lib/parse.ts";
import { fileToModelImage, recognizeScreenshots } from "../lib/vision.ts";
import { recognizeScreenshotsLocally, warmUpLocalOcr } from "../lib/local-ocr.ts";
import { ErrorBox, Field, Segmented, Spinner } from "../ui.tsx";
import { missingVisionConfig } from "../lib/settings.ts";
import { captureShortcutLabel, desktop } from "../lib/desktop.ts";

const MAX_IMAGES = 6;

export function InputPage({ ctx }: { ctx: AppCtx }) {
  const [mode, setMode] = useState<"window" | "paste" | "ocr">(desktop ? "window" : "paste");
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  // 默认在本机识别：截图不出这台设备，也不需要先配服务商。
  const [ocrEngine, setOcrEngine] = useState<"local" | "model">("local");
  const [problem, setProblem] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const contact = ctx.contacts.find((c) => c.id === ctx.contactId);

  function nextFromPaste() {
    setProblem("");
    const messages = parsePaste(text, contact ? [contact.name] : []);
    if (messages.length === 0) {
      setProblem("先粘贴聊天内容。");
      return;
    }
    ctx.setDraft({ source: "paste", messages });
    ctx.setTranscript(null);
    ctx.go("review");
  }

  async function recognize() {
    setProblem("");
    setError(null);
    if (files.length === 0) {
      setProblem("先选截图。");
      return;
    }
    const gateway = ctx.gateway;
    if (ocrEngine === "model") {
      if (!gateway) return;
      const missingVision = missingVisionConfig(ctx.settings, ctx.visionApiKey);
      if (missingVision.length > 0 && !ctx.offlineMode) {
        setProblem(`识图服务商还没配好：缺${missingVision.join("、")}。去设置页补上。`);
        return;
      }
    }
    setBusy(true);
    try {
      let messages;
      if (ocrEngine === "model" && gateway) {
        const images: ModelImage[] = [];
        for (const file of files) images.push(await fileToModelImage(file));
        messages = await recognizeScreenshots(gateway, images);
      } else {
        messages = await recognizeScreenshotsLocally(files);
      }
      if (messages.length === 0) {
        setProblem("没认出聊天内容，换一张清晰的截图试试。");
        return;
      }
      ctx.setDraft({ source: "ocr", messages });
      ctx.setTranscript(null);
      ctx.go("review");
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1>输入对话</h1>

      <Field label="对象（可选）">
        <select value={ctx.contactId} onChange={(e) => ctx.setContactId(e.target.value)}>
          <option value="">不关联档案</option>
          {ctx.contacts.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </Field>

      <Segmented
        label="输入方式"
        value={mode}
        onChange={(m) => {
          setMode(m);
          setProblem("");
          setError(null);
        }}
        options={[
          ...(desktop ? [{ id: "window" as const, label: "截取窗口" }] : []),
          { id: "paste", label: "粘贴文字" },
          { id: "ocr", label: "上传截图" },
        ]}
      />

      {mode === "window" ? (
        <>
          <p className="muted">
            选一个聊天窗口、框住消息区域，在这台电脑上识别文字，识别完逐条核对。截图不保存、不上传。快捷键 {captureShortcutLabel}。
          </p>
          {ctx.capture.status === "problem" && <p className="problem">{ctx.capture.message}</p>}
          {ctx.capture.status === "error" && <ErrorBox error={ctx.capture.error} onRetry={ctx.captureWindow} />}
          {ctx.capture.status === "busy" ? (
            <Spinner text="等你选窗口…" />
          ) : (
            <div className="actions">
              <button className="btn btn-primary" onClick={ctx.captureWindow}>
                截取聊天窗口
              </button>
            </div>
          )}
        </>
      ) : mode === "paste" ? (
        <>
          <Field label="聊天内容" hint={`每行一条，用“我：”“对方：”${contact ? `或“${contact.name}：”` : ""}开头；认不出的下一步再标。`}>
            <textarea
              rows={9}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={"对方：周六有空吗\n我：怎么啦"}
            />
          </Field>
          {problem && <p className="problem">{problem}</p>}
          <div className="actions">
            <button className="btn btn-primary" onClick={nextFromPaste}>
              下一步：核对
            </button>
          </div>
        </>
      ) : (
        <>
          <Segmented
            label="识别方式"
            value={ocrEngine}
            onChange={(engine) => {
              setOcrEngine(engine);
              setProblem("");
              setError(null);
            }}
            options={[
              { id: "local", label: "本机识别" },
              { id: "model", label: "视觉模型" },
            ]}
          />
          {ocrEngine === "model" && !ctx.gateway && <NeedsSetup ctx={ctx} />}
          <Field
            label={`聊天截图（最多 ${MAX_IMAGES} 张，按顺序）`}
            hint={
              ocrEngine === "local"
                ? "在这台设备上识别，截图不上传。第一次要先下载约 30 MB 的识别模型。识别完必须逐条核对。"
                : "截图会发给你配置的模型做识别，识别完必须逐条核对。"
            }
          >
            <input
              type="file"
              accept="image/*"
              multiple
              onChange={(e) => {
                setFiles(Array.from(e.target.files ?? []).slice(0, MAX_IMAGES));
                // 选图的工夫先把模型加载上。
                if (ocrEngine === "local") warmUpLocalOcr();
              }}
            />
          </Field>
          {files.length > 0 && <p className="muted">已选 {files.length} 张</p>}
          {problem && <p className="problem">{problem}</p>}
          {error != null && <ErrorBox error={error} onRetry={recognize} />}
          {busy ? (
            <Spinner text="识别中…" />
          ) : (
            <div className="actions">
              <button className="btn btn-primary" onClick={recognize} disabled={ocrEngine === "model" && !ctx.gateway}>
                识别并核对
              </button>
            </div>
          )}
        </>
      )}

      <p className="footnote">对话只留在这个页面的内存里，不存到本机，刷新就没了。</p>
    </>
  );
}
