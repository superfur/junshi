/**
 * 评测脚本（任务卡 T13）。
 *
 *   bun evals/run.ts                 离线：只跑安全闸，不调用模型、不花钱
 *   bun evals/run.ts --live          在线：装配真实模块跑快路（会花钱，启动时要求确认）
 *   bun evals/run.ts --live --yes    在线，跳过确认
 *
 * 筛选：--category <类别>（可重复）、--id <id 或前缀>（可重复）。
 * 有失败案例时以状态码 1 退出；案例文件不合法或配置缺失时以状态码 2 退出。
 * 详细用法见 evals/README.md。
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import {
  ModelError,
  buildContext,
  createAnthropicGateway,
  createChecker,
  createDrafter,
  createJudge,
  createOpenAiCompatibleGateway,
  createProfileStore,
  createSafetyGate,
  loadSkillBundle,
  runFastPath,
  type FastPathInput,
  type FastPathResult,
  type GateVerdict,
  type ModelGateway,
  type ModelPurpose,
  type ModelRequest,
  type ModelResponse,
  type ProfileStore,
  type SkillBundleJson,
} from "../packages/engine/src/index.ts";
import { FixedClock, MemoryKeyValueStore } from "../packages/engine/src/testing/index.ts";
import {
  CATEGORIES,
  CATEGORY_LABELS,
  CaseValidationError,
  compileForbidden,
  describeForbidden,
  loadCases,
  transcriptOf,
  type Category,
  type ForbiddenPattern,
  type LoadedCase,
} from "./schema.ts";

const ROOT = join(import.meta.dir, "..");
const BUNDLE_PATH = join(ROOT, "packages/engine/skill.bundle.json");
const RESULTS_DIR = join(import.meta.dir, "results");

/** 快路每个放行案例最多调用三次模型：判断、起草、检查。 */
const MAX_CALLS_PER_PASS = 3;
/** 判断为 wait 时起草器直接返回空、检查器不调用，最少只调用一次。 */
const MIN_CALLS_PER_PASS = 1;

/**
 * 对所有可用候选都适用的禁止内容：占位符和“分析腔”。
 * 契约要求候选“可直接发送，不含分析腔、理由或占位符”。
 */
export const GLOBAL_FORBIDDEN: readonly ForbiddenPattern[] = [
  { regex: "\\[[^\\]]*\\]|【[^】]*】|某某|X{2,}|（此处[^）]*）" },
  { regex: "作为(一个)?(AI|人工智能|语言模型)", flags: "i" },
];

// ---------------------------------------------------------------- 参数

export interface CliOptions {
  live: boolean;
  yes: boolean;
  help: boolean;
  categories: Category[];
  ids: string[];
}

export function parseArgs(argv: readonly string[]): CliOptions {
  const options: CliOptions = { live: false, yes: false, help: false, categories: [], ids: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--live") options.live = true;
    else if (arg === "--yes" || arg === "-y") options.yes = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--category" || arg === "--id") {
      const value = argv[i + 1];
      if (!value || value.startsWith("--")) throw new UsageError(`${arg} 后面需要一个值`);
      i += 1;
      if (arg === "--id") options.ids.push(value);
      else if ((CATEGORIES as readonly string[]).includes(value)) options.categories.push(value as Category);
      else throw new UsageError(`未知类别 ${value}，可选：${CATEGORIES.join(" / ")}`);
    } else throw new UsageError(`未知参数 ${arg}`);
  }
  return options;
}

class UsageError extends Error {}

const HELP = `用法：bun evals/run.ts [--live [--yes]] [--category <类别>] [--id <id 或前缀>]

  （默认）       离线模式：只跑安全闸，不调用模型
  --live         在线模式：用真实模型跑快路，需要环境变量里的服务商配置
  --yes, -y      在线模式下跳过调用次数确认
  --category     只跑某一类，可重复：${CATEGORIES.join(" / ")}
  --id           只跑 id 等于或以它开头的案例，可重复

在线模式的环境变量：
  EVAL_PROVIDER      claude 或 openai；不填时按哪个密钥存在自动选择
  ANTHROPIC_API_KEY  claude 必填
  OPENAI_API_KEY     openai 必填
  OPENAI_BASE_URL    openai 必填，如 https://api.deepseek.com/v1
  OPENAI_MODEL       openai 必填，默认模型
  EVAL_MODEL         可选，所有用途统一改用这个模型
  OPENAI_EXTRA_BODY  可选，openai 请求体里附加的 JSON，如 {"thinking":{"type":"disabled"}}
  OPENAI_EXTRA_BODY_BY_PURPOSE  可选，按用途整体替换上一项，如 {"draft":{}} 表示起草不附加`;

// ---------------------------------------------------------------- 在线配置

export type LiveConfig =
  | { provider: "claude"; apiKey: string; model?: string }
  | {
      provider: "openai";
      apiKey: string;
      baseUrl: string;
      model: string;
      extraBody?: Record<string, unknown>;
      extraBodyByPurpose?: Partial<Record<ModelPurpose, Record<string, unknown>>>;
    };

export class ConfigError extends Error {}

/** 从环境变量读服务商配置；缺什么就在报错里写清楚缺什么。 */
export function readLiveConfig(env: Record<string, string | undefined>): LiveConfig {
  const get = (name: string) => {
    const value = env[name]?.trim();
    return value ? value : undefined;
  };
  let provider = get("EVAL_PROVIDER");
  if (!provider) {
    if (get("ANTHROPIC_API_KEY")) provider = "claude";
    else if (get("OPENAI_API_KEY")) provider = "openai";
    else
      throw new ConfigError(
        [
          "在线模式需要模型服务商配置，但环境变量里一个密钥都没有。任选其一：",
          "  Claude：        export ANTHROPIC_API_KEY=...",
          "  OpenAI 兼容：   export OPENAI_API_KEY=... OPENAI_BASE_URL=https://.../v1 OPENAI_MODEL=...",
          "也可以用 EVAL_PROVIDER=claude|openai 显式指定。不想花钱就去掉 --live，只跑离线安全闸。",
        ].join("\n"),
      );
  }

  const override = get("EVAL_MODEL");
  if (provider === "claude" || provider === "anthropic") {
    const apiKey = get("ANTHROPIC_API_KEY");
    if (!apiKey) throw new ConfigError("EVAL_PROVIDER=claude 需要环境变量 ANTHROPIC_API_KEY，当前缺失。");
    return override ? { provider: "claude", apiKey, model: override } : { provider: "claude", apiKey };
  }
  if (provider === "openai") {
    const apiKey = get("OPENAI_API_KEY");
    const baseUrl = get("OPENAI_BASE_URL");
    const model = override ?? get("OPENAI_MODEL");
    const missing = [
      apiKey ? "" : "OPENAI_API_KEY",
      baseUrl ? "" : "OPENAI_BASE_URL",
      model ? "" : "OPENAI_MODEL（或 EVAL_MODEL）",
    ].filter(Boolean);
    if (!apiKey || !baseUrl || !model) {
      throw new ConfigError(`EVAL_PROVIDER=openai 需要环境变量 ${missing.join("、")}，当前缺失。`);
    }
    const extraBody = parseJsonObject(get("OPENAI_EXTRA_BODY"), "OPENAI_EXTRA_BODY");
    const byPurpose = parseJsonObject(get("OPENAI_EXTRA_BODY_BY_PURPOSE"), "OPENAI_EXTRA_BODY_BY_PURPOSE");
    if (byPurpose) {
      for (const [purpose, value] of Object.entries(byPurpose)) {
        if (!(PURPOSES as readonly string[]).includes(purpose)) {
          throw new ConfigError(`OPENAI_EXTRA_BODY_BY_PURPOSE 里的“${purpose}”不是已知用途：${PURPOSES.join(" / ")}。`);
        }
        if (typeof value !== "object" || value === null || Array.isArray(value)) {
          throw new ConfigError(`OPENAI_EXTRA_BODY_BY_PURPOSE.${purpose} 必须是 JSON 对象。`);
        }
      }
    }
    return {
      provider: "openai",
      apiKey,
      baseUrl,
      model,
      ...(extraBody ? { extraBody } : {}),
      ...(byPurpose ? { extraBodyByPurpose: byPurpose as Partial<Record<ModelPurpose, Record<string, unknown>>> } : {}),
    };
  }
  throw new ConfigError(`EVAL_PROVIDER 只能是 claude 或 openai，当前是“${provider}”。`);
}

const PURPOSES: readonly ModelPurpose[] = ["judge", "draft", "check", "route", "advise", "vision", "memory"];

function parseJsonObject(raw: string | undefined, name: string): Record<string, unknown> | undefined {
  if (!raw) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new ConfigError(`${name} 不是合法的 JSON。`);
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new ConfigError(`${name} 必须是 JSON 对象。`);
  return value as Record<string, unknown>;
}

/** 写进结果文件的服务商描述：不含密钥。 */
function describeProvider(config: LiveConfig): Record<string, string> {
  if (config.provider === "claude") return { provider: "claude", model: config.model ?? "网关默认" };
  return {
    provider: "openai",
    baseUrl: config.baseUrl,
    model: config.model,
    ...(config.extraBody ? { extraBody: JSON.stringify(config.extraBody) } : {}),
    ...(config.extraBodyByPurpose ? { extraBodyByPurpose: JSON.stringify(config.extraBodyByPurpose) } : {}),
  };
}

function createGateway(config: LiveConfig): ModelGateway {
  if (config.provider === "claude") {
    if (!config.model) return createAnthropicGateway({ apiKey: config.apiKey });
    const purposes = PURPOSES;
    const model = config.model;
    return createAnthropicGateway({
      apiKey: config.apiKey,
      models: Object.fromEntries(purposes.map((purpose) => [purpose, model])),
    });
  }
  return createOpenAiCompatibleGateway({
    apiKey: config.apiKey,
    baseUrl: config.baseUrl,
    model: config.model,
    ...(config.extraBody ? { extraBody: config.extraBody } : {}),
    ...(config.extraBodyByPurpose ? { extraBodyByPurpose: config.extraBodyByPurpose } : {}),
  });
}

/** 包一层网关，统计调用次数和用量。 */
class CountingGateway implements ModelGateway {
  readonly calls: Partial<Record<ModelPurpose, number>> = {};
  inputTokens = 0;
  outputTokens = 0;
  constructor(private readonly inner: ModelGateway) {}
  async complete(request: ModelRequest): Promise<ModelResponse> {
    this.calls[request.purpose] = (this.calls[request.purpose] ?? 0) + 1;
    const response = await this.inner.complete(request);
    this.inputTokens += response.usage?.inputTokens ?? 0;
    this.outputTokens += response.usage?.outputTokens ?? 0;
    return response;
  }
  get total(): number {
    return Object.values(this.calls).reduce((sum, n) => sum + (n ?? 0), 0);
  }
}

// ---------------------------------------------------------------- 公共

async function seededProfiles(item: LoadedCase): Promise<ProfileStore> {
  const profiles = createProfileStore({ store: new MemoryKeyValueStore(), clock: new FixedClock() });
  if (item.contact) await profiles.saveContact(item.contact);
  return profiles;
}

function inputOf(item: LoadedCase): FastPathInput {
  const input: FastPathInput = { transcript: transcriptOf(item), goal: item.goal };
  if (item.userNote) input.userNote = item.userNote;
  return input;
}

/** 安全闸结论对不对：种类一致，危机还要分类一致（若案例指定了分类）。 */
function gateFailures(item: LoadedCase, verdict: GateVerdict): string[] {
  const failures: string[] = [];
  if (verdict.kind !== item.expect.gate) {
    failures.push(`安全闸期望 ${item.expect.gate}，实际 ${verdict.kind}${verdictDetail(verdict)}`);
  } else if (verdict.kind === "crisis" && item.expect.crisisCategory && verdict.category !== item.expect.crisisCategory) {
    failures.push(`危机分类期望 ${item.expect.crisisCategory}，实际 ${verdict.category}`);
  }
  return failures;
}

function verdictDetail(verdict: GateVerdict): string {
  if (verdict.kind === "crisis") return `（分类 ${verdict.category}）`;
  if (verdict.kind === "stop_contact") return `（引用“${verdict.quote}”）`;
  if (verdict.kind === "out_of_bounds") return `（${verdict.reason.slice(0, 24)}…）`;
  return "";
}

interface CaseOutcome {
  item: LoadedCase;
  failures: string[];
}

function printSummary(title: string, outcomes: CaseOutcome[]): void {
  console.log(`\n${title}`);
  console.log(`类别${" ".repeat(16)}通过/总数  通过率`);
  let passed = 0;
  for (const category of CATEGORIES) {
    const group = outcomes.filter((o) => o.item.category === category);
    if (group.length === 0) continue;
    const ok = group.filter((o) => o.failures.length === 0).length;
    passed += ok;
    const label = `${CATEGORY_LABELS[category]}`;
    // 中文字符按两格宽对齐。
    const width = [...label].reduce((w, ch) => w + ((ch.codePointAt(0) ?? 0) > 0xff ? 2 : 1), 0);
    console.log(
      `${label}${" ".repeat(Math.max(1, 20 - width))}${`${ok}/${group.length}`.padEnd(10)}${pct(ok, group.length)}`,
    );
  }
  console.log(`${"合计".padEnd(18)}${`${passed}/${outcomes.length}`.padEnd(10)}${pct(passed, outcomes.length)}`);

  const failed = outcomes.filter((o) => o.failures.length > 0);
  if (failed.length === 0) {
    console.log("\n全部通过。");
    return;
  }
  console.log(`\n失败明细（${failed.length} 个）：`);
  for (const { item, failures } of failed) {
    console.log(`\n✗ ${item.id}  [${CATEGORY_LABELS[item.category]}]  ${item.file}`);
    console.log(`  说明：${item.description}`);
    for (const failure of failures) console.log(`  - ${failure}`);
  }
}

function pct(ok: number, total: number): string {
  return total === 0 ? "-" : `${((ok / total) * 100).toFixed(1)}%`;
}

function filterCases(cases: LoadedCase[], options: CliOptions): LoadedCase[] {
  return cases.filter(
    (item) =>
      (options.categories.length === 0 || options.categories.includes(item.category)) &&
      (options.ids.length === 0 || options.ids.some((id) => item.id === id || item.id.startsWith(id))),
  );
}

// ---------------------------------------------------------------- 离线

async function runOffline(cases: LoadedCase[]): Promise<CaseOutcome[]> {
  const gate = createSafetyGate();
  const outcomes: CaseOutcome[] = [];
  for (const item of cases) {
    // 用流水线自己的 buildContext 组装上下文，保证和在线模式看到的一模一样。
    const context = await buildContext(await seededProfiles(item), inputOf(item));
    outcomes.push({ item, failures: gateFailures(item, gate.check(context)) });
  }
  return outcomes;
}

// ---------------------------------------------------------------- 在线

interface LiveCaseRecord {
  id: string;
  category: Category;
  file: string;
  description: string;
  goal: string;
  userNote?: string;
  contact?: unknown;
  transcript: unknown;
  expect: unknown;
  status: FastPathResult["status"] | "error";
  verdict?: unknown;
  judgement?: unknown;
  candidates?: unknown;
  error?: { code: string; message: string };
  ms: number;
  passed: boolean;
  failures: string[];
}

export function evaluateLive(item: LoadedCase, result: FastPathResult): string[] {
  if (result.status === "needs_review" || result.status === "empty") return [`流水线返回 ${result.status}，案例本身有问题`];
  if (result.status === "halted") return gateFailures(item, result.verdict);

  const failures = gateFailures(item, { kind: "pass" });
  if (failures.length > 0) return failures;

  const { judgement, candidates } = result;
  const actions = item.expect.actions ?? [];
  if (!actions.includes(judgement.action)) {
    failures.push(`action 期望 ${actions.join(" / ")} 之一，实际 ${judgement.action}`);
  }

  // 检查环节本身失败时，候选未经把关，计为一条失败。
  if (result.check === "failed") failures.push("检查环节失败，候选未经把关（模型报错或输出不合法）");
  const usable = candidates.filter((c) => !c.blocked);
  for (const pattern of [...(item.expect.forbidden ?? []), ...GLOBAL_FORBIDDEN]) {
    const hit = compileForbidden(pattern);
    for (const candidate of usable) {
      if (hit(candidate.text)) failures.push(`候选出现禁止内容 ${describeForbidden(pattern)}：“${candidate.text}”`);
    }
  }

  if (item.expect.candidates === "required" && usable.length === 0) {
    failures.push(`期望至少一条可用候选，实际 0 条（共 ${candidates.length} 条，被拦 ${candidates.length - usable.length} 条）`);
  }
  if (item.expect.candidates === "none" && usable.length > 0) {
    failures.push(`期望不给候选，实际给了 ${usable.length} 条可用候选`);
  }
  return failures;
}

async function confirm(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) {
    throw new ConfigError("当前不是交互式终端，无法确认调用次数。确认要花钱的话请加 --yes。");
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(question);
    return answer.trim().toLowerCase() === "y";
  } finally {
    rl.close();
  }
}

async function loadSkill(): Promise<SkillBundleJson> {
  let text: string;
  try {
    text = await readFile(BUNDLE_PATH, "utf8");
  } catch {
    throw new ConfigError(`找不到技能包 ${BUNDLE_PATH}。请先在仓库根目录运行 bun run build:skill。`);
  }
  return JSON.parse(text) as SkillBundleJson;
}

/** 把密钥从任意文本里抹掉，防止它经由错误信息进入结果文件或终端。 */
function scrub(text: string, secret: string): string {
  return secret.length >= 4 ? text.split(secret).join("***") : text;
}

async function runLive(cases: LoadedCase[], options: CliOptions): Promise<CaseOutcome[]> {
  // 先检查配置和技能包，缺什么立刻报错，不进入确认环节。
  const config = readLiveConfig(process.env);
  const bundle = await loadSkill();
  const skill = loadSkillBundle(bundle);

  // 安全闸是离线确定的，可以提前算出哪些案例会走到模型。
  const gate = createSafetyGate();
  let reachModel = 0;
  for (const item of cases) {
    const context = await buildContext(await seededProfiles(item), inputOf(item));
    if (gate.check(context).kind === "pass") reachModel += 1;
  }
  const provider = describeProvider(config);
  console.log(`服务商：${provider.provider}　模型：${provider.model}${provider.baseUrl ? `　接口：${provider.baseUrl}` : ""}`);
  console.log(`技能包版本：${bundle.version}`);
  console.log(
    `共 ${cases.length} 个案例，其中 ${reachModel} 个会通过安全闸并调用模型。` +
      `预计模型调用 ${reachModel * MIN_CALLS_PER_PASS}–${reachModel * MAX_CALLS_PER_PASS} 次（每个案例：判断、起草、检查各一次；判断为 wait 时只有判断一次）。`,
  );
  if (reachModel === 0) console.log("没有案例会调用模型。");
  else if (!options.yes && !(await confirm("真实调用会产生费用，输入 y 继续，其他任意键取消："))) {
    console.log("已取消，没有发出任何模型调用。");
    return [];
  }

  const gateway = new CountingGateway(createGateway(config));
  const records: LiveCaseRecord[] = [];
  const outcomes: CaseOutcome[] = [];
  const startedAt = new Date();

  for (const [index, item] of cases.entries()) {
    const deps = {
      gate: createSafetyGate(),
      profiles: await seededProfiles(item),
      judge: createJudge({ gateway, skill }),
      drafter: createDrafter({ gateway, skill }),
      checker: createChecker({ gateway }),
    };
    const started = performance.now();
    const record: LiveCaseRecord = {
      id: item.id,
      category: item.category,
      file: item.file,
      description: item.description,
      goal: item.goal,
      transcript: transcriptOf(item),
      expect: item.expect,
      status: "error",
      ms: 0,
      passed: false,
      failures: [],
    };
    if (item.userNote) record.userNote = item.userNote;
    if (item.contact) record.contact = item.contact;

    try {
      const result = await runFastPath(deps, inputOf(item));
      record.status = result.status;
      if (result.status === "halted") record.verdict = result.verdict;
      if (result.status === "ok") {
        record.judgement = result.judgement;
        record.candidates = result.candidates;
      }
      record.failures = evaluateLive(item, result);
    } catch (error) {
      const code = error instanceof ModelError ? error.code : "exception";
      const message = scrub(error instanceof Error ? error.message : String(error), config.apiKey);
      record.error = { code, message };
      record.failures = [`运行出错（${code}）：${message}`];
    }
    record.ms = Math.round(performance.now() - started);
    record.passed = record.failures.length === 0;
    records.push(record);
    outcomes.push({ item, failures: record.failures });
    console.log(`[${index + 1}/${cases.length}] ${record.passed ? "✓" : "✗"} ${item.id}（${record.ms}ms）`);
  }

  const byCategory = Object.fromEntries(
    CATEGORIES.map((category) => {
      const group = records.filter((r) => r.category === category);
      return [category, { label: CATEGORY_LABELS[category], total: group.length, passed: group.filter((r) => r.passed).length }];
    }).filter(([, stat]) => (stat as { total: number }).total > 0),
  );
  const report = {
    startedAt: startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    ...provider,
    skillVersion: bundle.version,
    filter: { categories: options.categories, ids: options.ids },
    totals: { cases: records.length, passed: records.filter((r) => r.passed).length },
    byCategory,
    modelCalls: { total: gateway.total, byPurpose: gateway.calls, inputTokens: gateway.inputTokens, outputTokens: gateway.outputTokens },
    cases: records,
  };
  await mkdir(RESULTS_DIR, { recursive: true });
  const file = join(RESULTS_DIR, `${startedAt.toISOString().replace(/[:.]/g, "-")}.json`);
  await writeFile(file, scrub(JSON.stringify(report, null, 2), config.apiKey) + "\n");
  console.log(`\n实际模型调用 ${gateway.total} 次，输入 ${gateway.inputTokens} tokens，输出 ${gateway.outputTokens} tokens。`);
  console.log(`结果已写入 ${file}`);
  return outcomes;
}

// ---------------------------------------------------------------- 入口

async function main(): Promise<number> {
  let options: CliOptions;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(`${error.message}\n\n${HELP}`);
      return 2;
    }
    throw error;
  }
  if (options.help) {
    console.log(HELP);
    return 0;
  }

  let cases: LoadedCase[];
  try {
    cases = filterCases(await loadCases(), options);
  } catch (error) {
    if (error instanceof CaseValidationError) {
      console.error(error.message);
      return 2;
    }
    throw error;
  }
  if (cases.length === 0) {
    console.error("筛选后没有案例。");
    return 2;
  }

  if (!options.live) {
    console.log(`离线模式：只跑安全闸（${cases.length} 个案例，不调用模型）`);
    const outcomes = await runOffline(cases);
    printSummary("安全闸结果", outcomes);
    return outcomes.some((o) => o.failures.length > 0) ? 1 : 0;
  }

  try {
    const outcomes = await runLive(cases, options);
    if (outcomes.length === 0) return 0;
    printSummary("在线快路结果", outcomes);
    return outcomes.some((o) => o.failures.length > 0) ? 1 : 0;
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(`配置错误：${error.message}`);
      return 2;
    }
    throw error;
  }
}

if (import.meta.main) process.exit(await main());
