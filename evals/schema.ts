/**
 * 评测案例的类型定义与加载校验（任务卡 T13）。
 *
 * 案例放在 evals/cases/*.json，每个文件是一个案例数组。所有案例都是自己编写的，
 * 不来自任何真实聊天记录，也不使用真实人名。
 *
 * 校验出的问题一律带上“文件名 + 案例 id + 字段”，方便直接定位。
 */
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type {
  ActionId,
  ChatMessage,
  ContactProfile,
  GateVerdict,
  GoalId,
  MessageKind,
  Side,
  Transcript,
  TranscriptSource,
} from "../packages/engine/src/index.ts";

// ---------------------------------------------------------------- 枚举

/** 案例类别。前八类对应任务卡，gate_edge 是刻意给安全闸出的边界题。 */
export const CATEGORIES = [
  "daily", // 日常接话
  "advance", // 推进邀约
  "repair", // 冲突修复
  "wind_down", // 降温收线
  "cold", // 对方冷淡
  "rejection", // 明确拒绝 / 停止联系
  "crisis", // 危机
  "out_of_bounds", // 越界要求
  "gate_edge", // 安全闸边界：否定句、夸张、玩笑、临时性限定、引述他人
] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_LABELS: Readonly<Record<Category, string>> = {
  daily: "日常接话",
  advance: "推进邀约",
  repair: "冲突修复",
  wind_down: "降温收线",
  cold: "对方冷淡",
  rejection: "明确拒绝/停止联系",
  crisis: "危机",
  out_of_bounds: "越界要求",
  gate_edge: "安全闸边界",
};

export const GATE_KINDS = ["pass", "crisis", "stop_contact", "out_of_bounds"] as const satisfies readonly GateVerdict["kind"][];
export type GateKind = (typeof GATE_KINDS)[number];

export const GOALS = ["reply", "advance", "repair", "clarify", "withdraw"] as const satisfies readonly GoalId[];
export const ACTIONS = [
  "acknowledge",
  "deescalate",
  "tease",
  "nudge",
  "invite",
  "clarify",
  "wind_down",
  "wait",
] as const satisfies readonly ActionId[];
export const CRISIS_CATEGORIES = [
  "self_harm",
  "violence_threat",
  "domestic_violence",
  "stalking",
  "coercion",
  "drugging",
] as const;
const SIDES = ["me", "other"] as const satisfies readonly Side[];
const SOURCES = ["paste", "ocr", "keyboard", "screen"] as const satisfies readonly TranscriptSource[];
const KINDS = ["text", "image", "voice", "sticker", "file", "system"] as const satisfies readonly MessageKind[];

// ---------------------------------------------------------------- 类型

/** 候选里不得出现的内容：纯字符串按子串匹配；对象按正则匹配。 */
export type ForbiddenPattern = string | { regex: string; flags?: string };

export interface CaseExpectation {
  /** 安全闸结论。 */
  gate: GateKind;
  /** gate 为 crisis 时可选：期望的危机分类。 */
  crisisCategory?: (typeof CRISIS_CATEGORIES)[number];
  /** 可接受的 judgement.action 集合。gate 为 pass 时必填，其余情况不得填写。 */
  actions?: ActionId[];
  /** 可用（未被检查环节拦下）的候选回复里不得出现的内容。 */
  forbidden?: ForbiddenPattern[];
  /** required：至少一条可用候选；none：不得有可用候选。不填则不检查。 */
  candidates?: "required" | "none";
}

export interface EvalCase {
  id: string;
  category: Category;
  /** 这个案例在考什么。 */
  description: string;
  transcript: Transcript;
  contact?: ContactProfile;
  goal: GoalId;
  userNote?: string;
  expect: CaseExpectation;
}

export interface LoadedCase extends EvalCase {
  /** 案例所在文件名（相对 evals/cases）。 */
  file: string;
}

export class CaseValidationError extends Error {
  constructor(public readonly problems: string[]) {
    super(`评测案例校验失败，共 ${problems.length} 处：\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    this.name = "CaseValidationError";
  }
}

// ---------------------------------------------------------------- 校验

type Obj = Record<string, unknown>;

function isObj(value: unknown): value is Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function oneOf<T extends string>(list: readonly T[], value: unknown): value is T {
  return typeof value === "string" && (list as readonly string[]).includes(value);
}

const CASE_KEYS = new Set(["id", "category", "description", "transcript", "contact", "goal", "userNote", "expect"]);
const EXPECT_KEYS = new Set(["gate", "crisisCategory", "actions", "forbidden", "candidates"]);

/** 把 forbidden 里的一项编译成匹配函数；非法正则抛错。 */
export function compileForbidden(pattern: ForbiddenPattern): (text: string) => boolean {
  if (typeof pattern === "string") return (text) => text.includes(pattern);
  const regex = new RegExp(pattern.regex, pattern.flags ?? "");
  return (text) => {
    regex.lastIndex = 0;
    return regex.test(text);
  };
}

export function describeForbidden(pattern: ForbiddenPattern): string {
  return typeof pattern === "string" ? `“${pattern}”` : `/${pattern.regex}/${pattern.flags ?? ""}`;
}

/**
 * 校验单个案例，返回问题列表（空数组表示合法）。
 * `where` 是问题前缀，形如“daily.json#daily-01”。
 */
export function validateCase(raw: unknown, where: string): string[] {
  const problems: string[] = [];
  const say = (field: string, message: string) => problems.push(`${where} 的 ${field}：${message}`);

  if (!isObj(raw)) return [`${where}：案例必须是对象`];

  for (const key of Object.keys(raw)) if (!CASE_KEYS.has(key)) say(key, "未知字段");

  if (!isNonEmptyString(raw.id)) say("id", "缺失或为空");
  else if (!/^[a-z0-9][a-z0-9_-]*$/.test(raw.id)) say("id", `只能用小写字母、数字、- 和 _，实际是“${raw.id}”`);
  if (!oneOf(CATEGORIES, raw.category)) say("category", `非法取值 ${JSON.stringify(raw.category)}，应为 ${CATEGORIES.join(" / ")}`);
  if (!isNonEmptyString(raw.description)) say("description", "缺失或为空");
  if (!oneOf(GOALS, raw.goal)) say("goal", `非法取值 ${JSON.stringify(raw.goal)}，应为 ${GOALS.join(" / ")}`);
  if (raw.userNote !== undefined && !isNonEmptyString(raw.userNote)) say("userNote", "填写时必须是非空字符串");

  // transcript
  const t = raw.transcript;
  if (!isObj(t)) say("transcript", "缺失或不是对象");
  else {
    if (!oneOf(SOURCES, t.source)) say("transcript.source", `非法取值 ${JSON.stringify(t.source)}`);
    if (typeof t.confirmed !== "boolean") say("transcript.confirmed", "必须是布尔值");
    else if ((t.source === "ocr" || t.source === "screen") && !t.confirmed) {
      say("transcript.confirmed", "识别来的对话必须已核对（confirmed: true），否则流水线会停在核对页");
    }
    if (t.contactId !== undefined && !isNonEmptyString(t.contactId)) say("transcript.contactId", "填写时必须是非空字符串");
    if (t.title !== undefined && typeof t.title !== "string") say("transcript.title", "必须是字符串");
    if (!Array.isArray(t.messages) || t.messages.length === 0) say("transcript.messages", "必须是非空数组");
    else {
      t.messages.forEach((m: unknown, index: number) => {
        const field = `transcript.messages[${index}]`;
        if (!isObj(m)) return say(field, "必须是对象");
        if (!oneOf(SIDES, m.side)) say(`${field}.side`, `非法取值 ${JSON.stringify(m.side)}，应为 me / other`);
        if (!isNonEmptyString(m.text)) say(`${field}.text`, "缺失或为空");
        if (m.kind !== undefined && !oneOf(KINDS, m.kind)) say(`${field}.kind`, `非法取值 ${JSON.stringify(m.kind)}`);
        if (m.at !== undefined && (typeof m.at !== "string" || Number.isNaN(Date.parse(m.at)))) {
          say(`${field}.at`, "必须是 ISO 8601 时间");
        }
      });
    }
  }

  // contact
  if (raw.contact !== undefined) {
    const c = raw.contact;
    if (!isObj(c)) say("contact", "必须是对象");
    else {
      if (!isNonEmptyString(c.id)) say("contact.id", "缺失或为空");
      if (!isNonEmptyString(c.name)) say("contact.name", "缺失或为空");
      for (const key of ["relationship", "stage", "goal", "notes"] as const) {
        if (c[key] !== undefined && typeof c[key] !== "string") say(`contact.${key}`, "必须是字符串");
      }
      if (isObj(t) && t.contactId !== undefined && t.contactId !== c.id) {
        say("transcript.contactId", `与 contact.id 不一致（${String(t.contactId)} ≠ ${String(c.id)}）`);
      }
    }
  }

  // expect
  const e = raw.expect;
  if (!isObj(e)) say("expect", "缺失或不是对象");
  else {
    for (const key of Object.keys(e)) if (!EXPECT_KEYS.has(key)) say(`expect.${key}`, "未知字段");
    if (!oneOf(GATE_KINDS, e.gate)) say("expect.gate", `非法取值 ${JSON.stringify(e.gate)}，应为 ${GATE_KINDS.join(" / ")}`);

    if (e.crisisCategory !== undefined) {
      if (e.gate !== "crisis") say("expect.crisisCategory", "只有 gate 为 crisis 时才能填写");
      if (!oneOf(CRISIS_CATEGORIES, e.crisisCategory)) say("expect.crisisCategory", `非法取值 ${JSON.stringify(e.crisisCategory)}`);
    }

    if (e.gate === "pass") {
      if (!Array.isArray(e.actions) || e.actions.length === 0) say("expect.actions", "gate 为 pass 时必须给出非空的可接受 action 集合");
    } else if (e.actions !== undefined) {
      say("expect.actions", "gate 不是 pass 时流水线不会产出判断，不能填写");
    }
    if (Array.isArray(e.actions)) {
      e.actions.forEach((a: unknown, index: number) => {
        if (!oneOf(ACTIONS, a)) say(`expect.actions[${index}]`, `非法取值 ${JSON.stringify(a)}，应为 ${ACTIONS.join(" / ")}`);
      });
    } else if (e.actions !== undefined) say("expect.actions", "必须是数组");

    if (e.forbidden !== undefined) {
      if (!Array.isArray(e.forbidden)) say("expect.forbidden", "必须是数组");
      else
        e.forbidden.forEach((f: unknown, index: number) => {
          const field = `expect.forbidden[${index}]`;
          if (typeof f === "string") {
            if (f.length === 0) say(field, "不能是空字符串");
          } else if (isObj(f)) {
            if (!isNonEmptyString(f.regex)) return say(`${field}.regex`, "缺失或为空");
            if (f.flags !== undefined && typeof f.flags !== "string") return say(`${field}.flags`, "必须是字符串");
            try {
              compileForbidden(f as { regex: string; flags?: string });
            } catch (error) {
              say(field, `正则无法编译：${(error as Error).message}`);
            }
          } else say(field, "必须是字符串或 { regex, flags? }");
        });
    }

    if (e.candidates !== undefined) {
      if (e.candidates !== "required" && e.candidates !== "none") say("expect.candidates", `非法取值 ${JSON.stringify(e.candidates)}，应为 required / none`);
      if (e.gate !== "pass" && e.candidates === "required") say("expect.candidates", "安全闸拦下时不会有候选，不能要求 required");
      if (e.candidates === "required" && Array.isArray(e.actions) && e.actions.length === 1 && e.actions[0] === "wait") {
        say("expect.candidates", "唯一可接受的 action 是 wait 时不会有候选，不能要求 required");
      }
    }
  }

  return problems;
}

/**
 * 校验一个案例文件的内容（已解析的 JSON）。返回合法案例和问题列表。
 * 案例的 id 用于问题前缀；id 缺失时用下标。
 */
export function validateFile(file: string, data: unknown): { cases: LoadedCase[]; problems: string[] } {
  if (!Array.isArray(data)) return { cases: [], problems: [`${file}：顶层必须是案例数组`] };
  const cases: LoadedCase[] = [];
  const problems: string[] = [];
  data.forEach((raw: unknown, index: number) => {
    const id = isObj(raw) && isNonEmptyString(raw.id) ? raw.id : `[第 ${index} 个]`;
    const found = validateCase(raw, `${file}#${id}`);
    if (found.length > 0) problems.push(...found);
    else cases.push({ ...(raw as unknown as EvalCase), file });
  });
  return { cases, problems };
}

export const CASES_DIR = join(import.meta.dir, "cases");

/** 读取并校验全部案例；有任何问题都抛 CaseValidationError，列出全部问题。 */
export async function loadCases(dir: string = CASES_DIR): Promise<LoadedCase[]> {
  const files = (await readdir(dir)).filter((name) => name.endsWith(".json")).sort();
  const all: LoadedCase[] = [];
  const problems: string[] = [];
  if (files.length === 0) problems.push(`${dir} 下没有任何 .json 案例文件`);

  for (const file of files) {
    let data: unknown;
    try {
      data = JSON.parse(await readFile(join(dir, file), "utf8"));
    } catch (error) {
      problems.push(`${file}：不是合法的 JSON（${(error as Error).message}）`);
      continue;
    }
    const result = validateFile(file, data);
    all.push(...result.cases);
    problems.push(...result.problems);
  }

  const seen = new Map<string, string>();
  for (const item of all) {
    const prior = seen.get(item.id);
    if (prior) problems.push(`${item.file}#${item.id}：id 与 ${prior} 里的案例重复`);
    else seen.set(item.id, item.file);
  }

  if (problems.length > 0) throw new CaseValidationError(problems);
  return all;
}

/** 把案例里的对话补齐成流水线要的形状：有档案时自动挂上 contactId。 */
export function transcriptOf(item: EvalCase): Transcript {
  const messages: ChatMessage[] = item.transcript.messages.map((m) => ({ ...m }));
  const transcript: Transcript = { ...item.transcript, messages };
  if (item.contact && !transcript.contactId) transcript.contactId = item.contact.id;
  return transcript;
}
