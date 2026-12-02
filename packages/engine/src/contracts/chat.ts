/**
 * 对话数据契约。所有采集端（粘贴、截图识别、键盘、桌面读屏）都必须产出这个形状，
 * 引擎只认它，不关心消息从哪里来。
 */

/** 说话人。只有两方：用户自己，和对方。群聊不在范围内。 */
export type Side = "me" | "other";

export type MessageKind = "text" | "image" | "voice" | "sticker" | "file" | "system";

export interface ChatMessage {
  side: Side;
  /** 原文。非文字消息写一句占位说明（如“[图片]”），不要编内容。 */
  text: string;
  kind?: MessageKind;
  /** ISO 8601 时间；采集端拿不到就不填，不要猜。 */
  at?: string;
}

/** 消息的来源方式，决定是否必须经过用户核对。 */
export type TranscriptSource = "paste" | "ocr" | "keyboard" | "screen";

export interface Transcript {
  source: TranscriptSource;
  /**
   * 用户是否已核对过原文和说话人。
   * 规则：source 为 "ocr" 或 "screen" 时，confirmed 必须为 true 才能进入分析。
   */
  confirmed: boolean;
  /** 按时间正序。 */
  messages: ChatMessage[];
  /** 对应的对象档案 id；没有档案时不填。 */
  contactId?: string;
  /** 会话标题（对方昵称等），仅用于显示和去重。 */
  title?: string;
}

/** 回复口吻。实现放在风格包里，这里只定义标识。 */
export type StyleId = "steady" | "playful" | "direct" | (string & {});

/** 用户这一轮想达成的目标。 */
export type GoalId =
  | "reply" // 日常接话
  | "advance" // 推进 / 邀约
  | "repair" // 冲突修复
  | "clarify" // 澄清
  | "withdraw"; // 降级投入 / 收线
