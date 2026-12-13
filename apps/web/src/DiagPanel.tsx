/**
 * 诊断面板：地址里带 ?diag 时出现在页面底部，给真机调试用（尤其是没法远程调试的 iPhone）。
 * 只显示运行环境、识别耗时和报错，不显示任何聊天内容。
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import { drawSampleScreenshot, SAMPLE_EXPECTED } from "./lib/diag-sample.ts";
import { scoreSample } from "./lib/diag-score.ts";
import {
  describeRun,
  diagnosticsVersion,
  environmentReport,
  formatReport,
  ocrRuns,
  pageErrors,
  recordError,
  subscribeDiagnostics,
} from "./lib/diagnostics.ts";
import { recognizeCanvasLocally } from "./lib/local-ocr.ts";

export function DiagPanel() {
  const version = useSyncExternalStore(subscribeDiagnostics, diagnosticsVersion);
  const [environment, setEnvironment] = useState<Array<[string, string]>>([]);
  const [sample, setSample] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState("");

  // 每次有新的识别记录就重读一遍环境（内存占用、模型缓存会变）。
  useEffect(() => {
    let alive = true;
    void environmentReport().then((report) => {
      if (alive) setEnvironment(report);
    });
    return () => {
      alive = false;
    };
  }, [version]);

  async function runSample() {
    setBusy(true);
    setSample("识别中…");
    try {
      const messages = await recognizeCanvasLocally(drawSampleScreenshot());
      const score = scoreSample(SAMPLE_EXPECTED, messages);
      setSample(`文字对 ${score.textOk}/${score.total}，说话人对 ${score.sideOk}/${score.total}，多认出 ${score.extra} 条`);
    } catch (error) {
      recordError(error);
      setSample("失败，见下面的页面报错");
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(formatReport(environment, sample));
      setCopied("已复制");
    } catch {
      setCopied("复制不了，请截图");
    }
  }

  const runs = ocrRuns();
  const errors = pageErrors();
  return (
    <section className="diag" aria-label="诊断">
      <h2>诊断</h2>
      <p className="muted">只有运行环境、识别耗时和报错，没有聊天内容。去掉地址里的 ?diag 就不再显示。</p>
      <div className="actions">
        <button className="btn btn-small" onClick={() => void runSample()} disabled={busy}>
          用示例截图测一次
        </button>
        <button className="btn btn-small" onClick={() => void copy()}>
          复制诊断信息
        </button>
        {copied && <span className="muted">{copied}</span>}
      </div>
      {sample && <p>示例截图：{sample}</p>}
      <h3>识别记录</h3>
      {runs.length === 0 ? (
        <p className="muted">还没有。第一次包含下载和加载模型的时间，看第二次。</p>
      ) : (
        <ol>
          {runs.map((run, index) => (
            <li key={index}>{describeRun(run)}</li>
          ))}
        </ol>
      )}
      {errors.length > 0 && (
        <>
          <h3>页面报错</h3>
          <ul>
            {errors.map((text, index) => (
              <li key={index} className="problem">
                {text}
              </li>
            ))}
          </ul>
        </>
      )}
      <h3>运行环境</h3>
      <dl>
        {environment.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
