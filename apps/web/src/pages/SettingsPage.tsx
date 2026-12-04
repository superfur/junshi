import { useEffect, useState } from "react";
import { listStyles } from "@junshi/engine";
import type { AppCtx } from "../App.tsx";
import { store } from "../lib/engine.ts";
import { createGateway, testConnection } from "../lib/gateway.ts";
import { desktop } from "../lib/desktop.ts";
import {
  clearSecrets,
  missingConfig,
  missingVisionConfig,
  saveApiKey,
  saveSettings,
  saveVisionApiKey,
  type Provider,
  type Settings,
} from "../lib/settings.ts";
import { Card, ErrorBox, Field, Segmented, Spinner } from "../ui.tsx";

const STYLES = listStyles();

export function SettingsPage({ ctx }: { ctx: AppCtx }) {
  const [form, setForm] = useState<Settings>(ctx.settings);
  const [key, setKey] = useState(ctx.apiKey);
  const [showKey, setShowKey] = useState(false);
  const [visionKey, setVisionKey] = useState(ctx.visionApiKey);
  const [showVisionKey, setShowVisionKey] = useState(false);
  const [visionStatus, setVisionStatus] = useState<{ kind: "idle" } | { kind: "testing" } | { kind: "ok"; text: string } | { kind: "error"; error: unknown }>({ kind: "idle" });
  const [status, setStatus] = useState<{ kind: "idle" } | { kind: "testing" } | { kind: "ok"; text: string } | { kind: "error"; error: unknown }>({ kind: "idle" });
  const [saved, setSaved] = useState(false);
  const [problem, setProblem] = useState("");

  // 设置异步读完后同步到表单。
  useEffect(() => setForm(ctx.settings), [ctx.settings]);
  useEffect(() => setKey(ctx.apiKey), [ctx.apiKey]);
  useEffect(() => setVisionKey(ctx.visionApiKey), [ctx.visionApiKey]);

  const patch = (change: Partial<Settings>) => {
    setForm({ ...form, ...change });
    setSaved(false);
    setStatus({ kind: "idle" });
    setVisionStatus({ kind: "idle" });
  };

  async function save() {
    setProblem("");
    try {
      await saveSettings(store, form);
      await saveApiKey(store, key.trim());
      await saveVisionApiKey(store, visionKey.trim());
      await ctx.reloadSettings();
      setSaved(true);
    } catch (e) {
      setStatus({ kind: "error", error: e });
    }
  }

  async function test() {
    const missing = missingConfig(form, key);
    if (missing.length > 0) {
      setProblem(`先填：${missing.join("、")}。`);
      return;
    }
    setProblem("");
    setStatus({ kind: "testing" });
    try {
      const model = await testConnection(createGateway(form, key));
      setStatus({ kind: "ok", text: `连接成功（应答模型：${model}）` });
    } catch (e) {
      setStatus({ kind: "error", error: e });
    }
  }

  async function testVision() {
    const missing = [...missingConfig(form, key), ...missingVisionConfig(form, visionKey)];
    if (missing.length > 0) {
      setProblem(`先填：${missing.join("、")}。`);
      return;
    }
    setProblem("");
    setVisionStatus({ kind: "testing" });
    try {
      const model = await testConnection(createGateway(form, key, visionKey), "vision");
      setVisionStatus({ kind: "ok", text: `识图服务商连接成功（应答模型：${model}）。这只说明能连上，是否支持图片要用一张截图试过才知道。` });
    } catch (e) {
      setVisionStatus({ kind: "error", error: e });
    }
  }

  const isOpenAi = form.provider === "openai";
  const visionIsOpenAi = form.visionProvider === "openai";

  return (
    <>
      <h1>设置</h1>
      {import.meta.env.DEV && ctx.offlineMode && <p className="problem">离线测试模式下，分析不会用到这里的配置。</p>}

      <Card>
        <Field label="服务商">
          <Segmented<Provider>
            label="服务商"
            value={form.provider}
            onChange={(provider) => patch({ provider })}
            options={[
              { id: "anthropic", label: "Claude" },
              { id: "openai", label: "OpenAI 兼容" },
            ]}
          />
        </Field>
        {isOpenAi && (
          <Field label="服务地址" hint="填到 /v1 为止，需服务商允许浏览器直接访问。">
            <input
              value={form.baseUrl}
              onChange={(e) => patch({ baseUrl: e.target.value })}
              placeholder="https://api.example.com/v1"
              inputMode="url"
              autoComplete="off"
            />
          </Field>
        )}
        <Field label="API 密钥">
          <div className="inline-form">
            <input
              type={showKey ? "text" : "password"}
              value={key}
              onChange={(e) => {
                setKey(e.target.value);
                setSaved(false);
              }}
              autoComplete="off"
              spellCheck={false}
            />
            <button type="button" className="btn btn-small" onClick={() => setShowKey(!showKey)}>
              {showKey ? "隐藏" : "显示"}
            </button>
          </div>
        </Field>
        <Field label={isOpenAi ? "模型" : "模型（可选）"} hint={isOpenAi ? undefined : "留空用默认模型。"}>
          <input value={form.model} onChange={(e) => patch({ model: e.target.value })} autoComplete="off" spellCheck={false} />
        </Field>
        {!form.visionSeparate && (
          <Field label="识图模型（可选）" hint="截图识别用；留空则同上。">
            <input value={form.visionModel} onChange={(e) => patch({ visionModel: e.target.value })} autoComplete="off" spellCheck={false} />
          </Field>
        )}
        <Field label="默认口吻">
          <select value={form.style} onChange={(e) => patch({ style: e.target.value })}>
            {STYLES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </Field>

        <div className="subsection">
          <label className="check">
            <input type="checkbox" checked={form.visionSeparate} onChange={(e) => patch({ visionSeparate: e.target.checked })} />
            截图识别用另一家服务商
          </label>
          <p className="muted small">上面的模型不支持图片时（例如只用 DeepSeek 对话模型），给截图识别单独配一家支持图片的服务商。粘贴文字不受影响。</p>
          {form.visionSeparate && (
            <>
              <Field label="识图服务商">
                <Segmented<Provider>
                  label="识图服务商"
                  value={form.visionProvider}
                  onChange={(visionProvider) => patch({ visionProvider })}
                  options={[
                    { id: "openai", label: "OpenAI 兼容" },
                    { id: "anthropic", label: "Claude" },
                  ]}
                />
              </Field>
              {visionIsOpenAi && (
                <Field label="识图服务地址" hint="填到 /v1 为止。">
                  <input
                    value={form.visionBaseUrl}
                    onChange={(e) => patch({ visionBaseUrl: e.target.value })}
                    placeholder="https://api.example.com/v1"
                    inputMode="url"
                    autoComplete="off"
                  />
                </Field>
              )}
              <Field label="识图密钥">
                <div className="inline-form">
                  <input
                    type={showVisionKey ? "text" : "password"}
                    value={visionKey}
                    onChange={(e) => {
                      setVisionKey(e.target.value);
                      setSaved(false);
                    }}
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <button type="button" className="btn btn-small" onClick={() => setShowVisionKey(!showVisionKey)}>
                    {showVisionKey ? "隐藏" : "显示"}
                  </button>
                </div>
              </Field>
              <Field label={visionIsOpenAi ? "识图模型" : "识图模型（可选）"} hint={visionIsOpenAi ? "要选支持图片输入的模型。" : "留空用默认模型。"}>
                <input value={form.visionModel} onChange={(e) => patch({ visionModel: e.target.value })} autoComplete="off" spellCheck={false} />
              </Field>
              {visionStatus.kind === "testing" && <Spinner text="测试中…" />}
              {visionStatus.kind === "ok" && <p className="ok-text">{visionStatus.text}</p>}
              {visionStatus.kind === "error" && <ErrorBox error={visionStatus.error} />}
              <div className="actions">
                <button className="btn" onClick={testVision} disabled={visionStatus.kind === "testing"}>
                  测试识图连接
                </button>
              </div>
            </>
          )}
        </div>

        <p className="privacy">
          {desktop
            ? "密钥用系统钥匙串加密，只保存在这台电脑上。请求直接从这台电脑发往你配置的服务商，不经过任何其他服务器。"
            : "密钥只保存在这台设备的浏览器里。请求直接从浏览器发往你配置的服务商，不经过任何其他服务器。"}
        </p>

        {problem && <p className="problem">{problem}</p>}
        {status.kind === "testing" && <Spinner text="测试中…" />}
        {status.kind === "ok" && <p className="ok-text">{status.text}</p>}
        {status.kind === "error" && <ErrorBox error={status.error} />}
        <div className="actions">
          <button className="btn btn-primary" onClick={save}>
            {saved ? "已保存" : "保存"}
          </button>
          <button className="btn" onClick={test} disabled={status.kind === "testing"}>
            测试连接
          </button>
        </div>
      </Card>

      <Card tone="danger">
        <h3>清空全部本机数据</h3>
        <p className="small">删除密钥、设置、档案、记忆和咨询记录。无法恢复。</p>
        <div className="actions">
          <button
            className="btn btn-danger"
            onClick={async () => {
              if (!confirm("清空本机的全部数据？包括密钥、档案、记忆和咨询记录，无法恢复。")) return;
              await store.clearAll();
              await clearSecrets();
              ctx.resetAll();
              await ctx.reloadSettings();
              await ctx.reloadContacts();
              setStatus({ kind: "idle" });
              setSaved(false);
              alert("已清空。");
            }}
          >
            清空
          </button>
        </div>
      </Card>
    </>
  );
}
