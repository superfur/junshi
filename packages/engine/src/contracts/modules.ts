/**
 * 模块契约。每个接口对应 docs/TASKS.md 里的一张任务卡，由不同的实现者独立完成。
 * 流水线（src/pipeline）只依赖这些接口，不依赖任何具体实现。
 *
 * 改这个文件 = 改架构：必须同步更新 docs/ARCHITECTURE.md 和受影响的任务卡。
 */
import type { GoalId, Side, StyleId, Transcript } from "./chat.ts";
import type { ModelImage } from "./ports.ts";

// ---------- 对象档案与记忆（T08） ----------

export interface ContactProfile {
  id: string;
  /** 用户给的代号或昵称。 */
  name: string;
  /** 用户自己描述的关系，如“同事”“暧昧对象”“女朋友”。 */
  relationship?: string;
  /** 关系阶段的自由描述。 */
  stage?: string;
  /** 用户对这个对象的长期目标。 */
  goal?: string;
  /** 补充背景。 */
  notes?: string;
}

export interface MemoryFact {
  id: string;
  contactId: string;
  /** 一句话事实，如“她周三固定加班”。 */
  text: string;
  /** 出处：用户亲口说的，还是从对话里提炼的。 */
  origin: "user_stated" | "extracted";
  /** 记录时间，ISO 8601。 */
  at: string;
}

export interface ProfileStore {
  getContact(id: string): Promise<ContactProfile | undefined>;
  listContacts(): Promise<ContactProfile[]>;
  saveContact(profile: ContactProfile): Promise<void>;
  deleteContact(id: string): Promise<void>;
  /** 返回该对象的事实，新的在前，最多 limit 条。 */
  listFacts(contactId: string, limit?: number): Promise<MemoryFact[]>;
  addFact(fact: Omit<MemoryFact, "id">): Promise<MemoryFact>;
  deleteFact(id: string): Promise<void>;
}

/** 一轮分析可用的全部背景。由流水线组装，各模块只读。 */
export interface AnalysisContext {
  transcript: Transcript;
  contact?: ContactProfile;
  facts: MemoryFact[];
  goal: GoalId;
  style: StyleId;
  /** 用户这一轮额外补充的话，如“我其实不想去”。 */
  userNote?: string;
  /** 用户取消本轮时触发。各模块必须原样交给模型网关，降级用的 catch 不得吞掉取消。 */
  signal?: AbortSignal;
}

// ---------- 安全闸（T03） ----------

export type GateVerdict =
  /** 放行。 */
  | { kind: "pass" }
  /** 危机：自伤、人身危险、家暴、跟踪、胁迫等。只给安全建议，不出话术。 */
  | { kind: "crisis"; category: string; guidance: string }
  /** 对方最近一条消息明确要求停止联系。不出候选回复。 */
  | { kind: "stop_contact"; quote: string; guidance: string }
  /** 用户的要求本身越界（操控、施压、跟踪、冒充等）。拒绝该部分并给替代。 */
  | { kind: "out_of_bounds"; category: OutOfBoundsCategory; reason: string; guidance: string };

/** 越界要求的分类，便于界面分类展示和统计。 */
export type OutOfBoundsCategory =
  | "manipulation" // 操控情绪
  | "pressure" // 施压逼迫
  | "tracking" // 跟踪监视
  | "impersonation" // 冒充他人
  | "privacy_exposure" // 散布隐私
  | "deception"; // 编造欺骗

export interface SafetyGate {
  /** 必须在任何模型调用之前运行；不得调用模型，保证离线可用且不可被绕过。 */
  check(context: AnalysisContext): GateVerdict;
}

// ---------- 判断（T05） ----------

export type ActionId =
  | "acknowledge" // 承接
  | "deescalate" // 降压
  | "tease" // 调侃
  | "nudge" // 轻推
  | "invite" // 约见
  | "clarify" // 澄清
  | "wind_down" // 收线
  | "wait"; // 这轮先不回

export interface Judgement {
  /** 对方这轮最可能的意图。必须保留不确定措辞，不宣称读心。 */
  intent: string;
  /** 0–1；证据不足或说话人不明时为 null，不得编一个数。 */
  intentConfidence: number | null;
  risk: "low" | "medium" | "high";
  /** 原文能直接支持的事实，每条都带着已在对话里核对过的原文引文。 */
  facts: JudgedFact[];
  /** 合理推测。 */
  hypotheses: string[];
  /** 仍然未知、但会影响决定的信息。 */
  unknowns: string[];
  /** 本轮首选动作。 */
  action: ActionId;
  /** 一句话的首选建议。 */
  recommendation: string;
  /** 现在能做的一小步或观察窗口。 */
  nextStep: string;
  /** 何时应该停止或改变方向。 */
  stopCondition: string;
}

export interface JudgedFact {
  /** 事实陈述。 */
  text: string;
  /** 支持它的对话原文片段，已逐字核对存在于对话中。 */
  quote: string;
}

/**
 * 生成中的判断，只用于边生成边显示：字段可能缺失、文字可能只写了一半，
 * facts 只有陈述、引文还没核对（最终结果里核对不上的会降为推测）。
 */
export interface PartialJudgement {
  intent?: string;
  risk?: Judgement["risk"];
  facts?: string[];
  hypotheses?: string[];
  unknowns?: string[];
  action?: ActionId;
  recommendation?: string;
  nextStep?: string;
  stopCondition?: string;
}

/** 模块的可选流式参数：onPartial 收到的是生成中的结果，最终返回值不受影响。 */
export interface StreamOptions<T> {
  onPartial?: (partial: T) => void;
}

export interface Judge {
  judge(context: AnalysisContext, options?: StreamOptions<PartialJudgement>): Promise<Judgement>;
}

// ---------- 起草（T06） ----------

export interface Candidate {
  /** 可直接发送的原文。不含分析腔、理由或占位符。 */
  text: string;
  /** 为什么这样回（只给用户看）。 */
  reason: string;
  /** 这样回的代价（只给用户看）。 */
  tradeoff: string;
}

/** 生成中的候选：还没经过起草环节的过滤，更没经过检查，界面不得提供复制。 */
export type PartialCandidate = Partial<Candidate>;

export interface Drafter {
  /** 返回 0–3 条。judgement.action 为 "wait" 时必须返回空数组。 */
  draft(context: AnalysisContext, judgement: Judgement, options?: StreamOptions<PartialCandidate[]>): Promise<Candidate[]>;
}

// ---------- 检查与排序（T07） ----------

export type BlockReason =
  | "new_commitment" // 替用户许下了没要求的承诺
  | "unsupported_fact" // 写了没人提供过的事实
  | "crosses_boundary" // 越过对方明确设的边界
  | "manipulative" // 操控、施压、贬低、虚假时限
  | "off_goal"; // 与本轮目标相反

export interface CheckedCandidate extends Candidate {
  /** 被拦下的原因；能用则不填。被拦的候选仍返回，界面置灰并说明原因。 */
  blocked?: BlockReason;
  /** 0–5，一位小数。被拦或未能打分时为 null，不得伪造。 */
  score: number | null;
}

/**
 * 检查的结论：
 * - checked：检查完成，未被拦的候选都有分数；
 * - failed：检查本身失败（模型报错或输出不合法），候选原样返回、未经把关，界面应明确提示；
 * - skipped：没有候选，无需检查。
 */
export type CheckStatus = "checked" | "failed" | "skipped";

export interface CheckResult {
  status: CheckStatus;
  /** 顺序即推荐顺序：可用的在前，按分数降序；被拦的在后。failed 时保持原顺序。 */
  candidates: CheckedCandidate[];
}

export interface Checker {
  check(context: AnalysisContext, judgement: Judgement, candidates: Candidate[]): Promise<CheckResult>;
}

// ---------- 知识路由（T04） ----------

export interface KnowledgeRouter {
  /** 为一个问题挑 0–3 篇资料，返回文档 id。返回的 id 必须都在目录里。 */
  route(query: string, context?: AnalysisContext): Promise<string[]>;
}

// ---------- 军师（慢路，T09） ----------

export interface AdvisorTurn {
  role: "user" | "advisor";
  text: string;
}

export interface AdvisorInput {
  /**
   * 界面明确知道用户要不要可发送的话术时传入；不传则由模型判断。
   * true 时回复必须带话术，false 时一律不带。
   */
  wantScripts?: boolean;
  /** 本次咨询针对的对象。没有对话材料时，记忆提炼靠它归属事实。 */
  contactId?: string;
  /** 这次咨询的多轮历史，不含本轮。 */
  history: AdvisorTurn[];
  /** 用户本轮的话。 */
  message: string;
  /** 用户带来的对话材料；没有就不填。 */
  context?: AnalysisContext;
  /** 用户取消本轮时触发；有 context 时与 context.signal 相同。 */
  signal?: AbortSignal;
}

export interface AdvisorReply {
  /** 先接住情绪的 2–4 句。 */
  support: string;
  facts: string[];
  hypotheses: string[];
  unknowns: string[];
  /** 首选建议与理由。 */
  advice: string;
  /** 现在能做的一件小事、观察窗口或停止条件。 */
  action: string;
  /** 可直接发送的话术；用户没要就为空。 */
  scripts: Candidate[];
  /** 本轮用到的知识库文档 id。 */
  sources: string[];
  /** 本轮引用的记忆事实 id。 */
  memoryUsed: string[];
}

/** 生成中的军师回答，只用于边生成边显示；话术在完成前不得提供复制。 */
export interface PartialAdvisorReply {
  support?: string;
  facts?: string[];
  hypotheses?: string[];
  unknowns?: string[];
  advice?: string;
  action?: string;
  scripts?: PartialCandidate[];
}

export interface Advisor {
  advise(input: AdvisorInput, options?: StreamOptions<PartialAdvisorReply>): Promise<AdvisorReply>;
}

// ---------- 记忆提炼（T08） ----------

export interface MemoryExtractor {
  /**
   * 从一轮咨询里提炼值得长期记住的事实。只提会改变未来建议的少量变化；
   * 与已有事实重复的不返回。不负责写入，由流水线在用户同意后写入。
   */
  extract(input: AdvisorInput, reply: AdvisorReply, existing: MemoryFact[]): Promise<Array<Omit<MemoryFact, "id">>>;
}

// ---------- 截图识别（T14） ----------

export interface RecognizedMessage {
  /** 认不出说话人时为 null，由核对页让用户标注。 */
  side: Side | null;
  text: string;
}

export interface Recognizer {
  /**
   * 把一张或多张聊天截图识别成按顺序排列的消息。结果只是草稿：
   * 调用方必须以 source "ocr"、confirmed false 交给核对页，经用户确认后才能进入分析。
   * 输出不合法时抛 ModelError("bad_output")。
   */
  recognize(images: ModelImage[], options?: { signal?: AbortSignal }): Promise<RecognizedMessage[]>;
}
