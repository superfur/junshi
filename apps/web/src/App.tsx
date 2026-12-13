import { DiagPanel } from "./DiagPanel.tsx";
import { diagnosticsEnabled } from "./lib/diagnostics.ts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { runFastPath, type Candidate, type ContactProfile, type Judgement, type PartialCandidate, type PartialJudgement, type FastPathProgress, type FastPathResult, type GoalId, type ModelGateway, type StyleId, type Transcript } from "@junshi/engine";
import type { OfflineGateway } from "./dev/offline-gateway.ts";
import { fastDeps, profiles, store } from "./lib/engine.ts";
import { desktop } from "./lib/desktop.ts";
import { createGateway } from "./lib/gateway.ts";
import { draftId, type DraftMessage } from "./lib/parse.ts";
import { DEFAULT_SETTINGS, loadApiKey, loadSettings, loadVisionApiKey, missingConfig, type Settings } from "./lib/settings.ts";
import { AdvisorPage } from "./pages/AdvisorPage.tsx";
import { ContactsPage } from "./pages/ContactsPage.tsx";
import { InputPage } from "./pages/InputPage.tsx";
import { ResultPage } from "./pages/ResultPage.tsx";
import { ReviewPage } from "./pages/ReviewPage.tsx";
import { SettingsPage } from "./pages/SettingsPage.tsx";

export type PageId = "input" | "review" | "result" | "advisor" | "contacts" | "settings";

const NAV: Array<{ id: PageId; label: string }> = [
  { id: "input", label: "输入" },
  { id: "result", label: "结果" },
  { id: "advisor", label: "问军师" },
  { id: "contacts", label: "档案" },
  { id: "settings", label: "设置" },
];

const PAGES: PageId[] = ["input", "review", "result", "advisor", "contacts", "settings"];

function pageFromHash(): PageId {
  const id = location.hash.replace(/^#\/?/, "") as PageId;
  return PAGES.includes(id) ? id : "input";
}

/** 待核对的对话草稿。只在内存里，不写本机存储。 */
export interface Draft {
  source: "paste" | "ocr";
  messages: DraftMessage[];
}

export interface AnalysisOptions {
  goal: GoalId;
  style: StyleId;
  userNote: string;
}

/** 桌面端截取聊天窗口的进度。 */
export type CaptureState =
  | { status: "idle" }
  | { status: "busy" }
  | { status: "problem"; message: string }
  | { status: "error"; error: unknown };

export type FastState =
  | { status: "idle" }
  /**
   * 进行中：边生成边带上中间结果，供界面提前展示。
   * partialJudgement / partialDrafts 是生成中的半成品；judgement / drafts 是定稿（候选仍未检查）。
   */
  | {
      status: "loading";
      partialJudgement?: PartialJudgement;
      judgement?: Judgement;
      partialDrafts?: PartialCandidate[];
      drafts?: Candidate[];
    }
  | { status: "error"; error: unknown }
  | { status: "done"; result: FastPathResult };

export interface AppCtx {
  go: (page: PageId) => void;
  settings: Settings;
  apiKey: string;
  visionApiKey: string;
  reloadSettings: () => Promise<void>;
  /** 未配置好时为 null；离线测试模式下是离线网关。 */
  gateway: ModelGateway | null;
  offlineMode: string | null;
  contacts: ContactProfile[];
  reloadContacts: () => Promise<void>;
  contactId: string;
  setContactId: (id: string) => void;
  draft: Draft | null;
  setDraft: (draft: Draft | null) => void;
  /** 用户确认过的对话。 */
  transcript: Transcript | null;
  setTranscript: (transcript: Transcript | null) => void;
  options: AnalysisOptions;
  setOptions: (options: AnalysisOptions) => void;
  fast: FastState;
  /** 用确认过的对话跑快路并跳到结果页。 */
  startFastPath: (transcript: Transcript) => void;
  /** 取消正在进行的快路分析：中断模型请求，回到未开始状态。 */
  cancelFastPath: () => void;
  resetAll: () => void;
  /** 桌面端：截取聊天窗口并在本机识别，成功后进核对页。浏览器里不会被调用。 */
  captureWindow: () => void;
  capture: CaptureState;
}

function toLoadingState(p: FastPathProgress): FastState {
  switch (p.stage) {
    case "judging":
      return { status: "loading", partialJudgement: p.partial };
    case "judged":
      return { status: "loading", judgement: p.judgement };
    case "drafting":
      return { status: "loading", judgement: p.judgement, partialDrafts: p.partial };
    case "drafted":
      return { status: "loading", judgement: p.judgement, drafts: p.drafts };
  }
}

export function App({ offline }: { offline: OfflineGateway | undefined }) {
  const [page, setPage] = useState<PageId>(pageFromHash);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [apiKey, setApiKey] = useState("");
  const [visionApiKey, setVisionApiKey] = useState("");
  const [contacts, setContacts] = useState<ContactProfile[]>([]);
  const [contactId, setContactId] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [transcript, setTranscript] = useState<Transcript | null>(null);
  const [options, setOptions] = useState<AnalysisOptions>({ goal: "reply", style: "steady", userNote: "" });
  const [fast, setFast] = useState<FastState>({ status: "idle" });
  const [capture, setCapture] = useState<CaptureState>({ status: "idle" });
  // 只认最近一次运行的结果，旧的晚到结果丢弃。
  const runToken = useRef(0);
  const fastAbort = useRef<AbortController | null>(null);

  useEffect(() => {
    const onHash = () => setPage(pageFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const go = useCallback((next: PageId) => {
    location.hash = `/${next}`;
    setPage(next);
    window.scrollTo(0, 0);
  }, []);

  const reloadSettings = useCallback(async () => {
    const loaded = await loadSettings(store);
    setSettings(loaded);
    setApiKey(await loadApiKey(store));
    setVisionApiKey(await loadVisionApiKey(store));
    setOptions((current) => ({ ...current, style: loaded.style }));
  }, []);

  const reloadContacts = useCallback(async () => {
    setContacts(await profiles.listContacts());
  }, []);

  useEffect(() => {
    void reloadSettings();
    void reloadContacts();
  }, [reloadSettings, reloadContacts]);

  const gateway = useMemo<ModelGateway | null>(() => {
    if (import.meta.env.DEV && offline) return offline.gateway;
    return missingConfig(settings, apiKey).length === 0 ? createGateway(settings, apiKey, visionApiKey) : null;
  }, [offline, settings, apiKey, visionApiKey]);

  const captureWindow = useCallback(async () => {
    if (!desktop) return;
    go("input");
    setCapture({ status: "busy" });
    try {
      const result = await desktop.captureChat();
      if (result.status === "ok") {
        // 本机识别的结果只是草稿，和上传截图一样必须先核对。
        setDraft({ source: "ocr", messages: result.messages.map((m) => ({ id: draftId(), side: m.side, text: m.text })) });
        setTranscript(null);
        setCapture({ status: "idle" });
        go("review");
      } else if (result.status === "denied") {
        setCapture({ status: "problem", message: result.message });
      } else if (result.status === "empty") {
        setCapture({ status: "problem", message: "没认出聊天内容。框选时只框住消息区域再试一次。" });
      } else {
        setCapture({ status: "idle" });
      }
    } catch (error) {
      setCapture({ status: "error", error });
    }
  }, [go]);

  // 全局快捷键（macOS ⌘⇧K，Windows Ctrl+Shift+K）触发的截取。
  useEffect(() => desktop?.onCaptureRequest(() => void captureWindow()), [captureWindow]);

  const ctx: AppCtx = {
    go,
    settings,
    apiKey,
    visionApiKey,
    reloadSettings,
    gateway,
    offlineMode: offline?.mode ?? null,
    contacts,
    reloadContacts,
    contactId,
    setContactId,
    draft,
    setDraft,
    transcript,
    setTranscript,
    options,
    setOptions,
    fast,
    startFastPath: (confirmed) => {
      go("result");
      const token = ++runToken.current;
      fastAbort.current?.abort();
      const controller = new AbortController();
      fastAbort.current = controller;
      if (!gateway) {
        setFast({ status: "idle" });
        return;
      }
      setFast({ status: "loading" });
      const input = {
        transcript: confirmed,
        goal: options.goal,
        style: options.style,
        ...(options.userNote.trim() ? { userNote: options.userNote.trim() } : {}),
        signal: controller.signal,
        onProgress: (p: FastPathProgress) => {
          if (token !== runToken.current) return;
          setFast(toLoadingState(p));
        },
      };
      runFastPath(fastDeps(gateway), input).then(
        (result) => token === runToken.current && setFast({ status: "done", result }),
        (error: unknown) => token === runToken.current && setFast({ status: "error", error }),
      );
    },
    cancelFastPath: () => {
      runToken.current++;
      fastAbort.current?.abort();
      fastAbort.current = null;
      setFast({ status: "idle" });
    },
    captureWindow: () => void captureWindow(),
    capture,
    resetAll: () => {
      runToken.current++;
      fastAbort.current?.abort();
      fastAbort.current = null;
      setDraft(null);
      setTranscript(null);
      setContactId("");
      setFast({ status: "idle" });
    },
  };

  const navPage = page === "review" ? "input" : page;

  return (
    <div className="app">
      <header className="topbar">
        {import.meta.env.DEV && offline && (
          // 只在开发环境出现；样式写在这里，生产产物里不留任何痕迹。
          <div
            role="note"
            style={{ background: "#b3261e", color: "#fff", padding: "8px 16px", fontSize: 14, fontWeight: 600, textAlign: "center" }}
          >
            开发用离线测试网关（{offline.mode}）：不发请求，
            {offline.mode === "demo" ? "所有结果都是写死的样例，不是模型输出。" : "每次调用都模拟报错。"}
          </div>
        )}
        <div className="bar">
          <span className="brand">军师</span>
          <nav aria-label="页面">
            {NAV.map((item) => (
              <a
                key={item.id}
                href={`#/${item.id}`}
                className={navPage === item.id ? "on" : ""}
                aria-current={navPage === item.id ? "page" : undefined}
              >
                {item.label}
              </a>
            ))}
          </nav>
        </div>
      </header>
      <main className="page">
        {page === "input" && <InputPage ctx={ctx} />}
        {page === "review" && <ReviewPage ctx={ctx} />}
        {page === "result" && <ResultPage ctx={ctx} />}
        {page === "advisor" && <AdvisorPage ctx={ctx} />}
        {page === "contacts" && <ContactsPage ctx={ctx} />}
        {page === "settings" && <SettingsPage ctx={ctx} />}
      </main>
      {diagnosticsEnabled && <DiagPanel />}
    </div>
  );
}

/** 没配置好模型时的提示。 */
export function NeedsSetup({ ctx }: { ctx: AppCtx }) {
  const missing = missingConfig(ctx.settings, ctx.apiKey);
  return (
    <div className="notice">
      <p>还没配置模型：缺{missing.join("、")}。</p>
      <button className="btn btn-small" onClick={() => ctx.go("settings")}>
        去设置
      </button>
    </div>
  );
}
