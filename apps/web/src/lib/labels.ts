/** 枚举值的中文显示名。 */
import type { ActionId, BlockReason, GoalId, OutOfBoundsCategory } from "@junshi/engine";

export const GOALS: Array<{ id: GoalId; label: string }> = [
  { id: "reply", label: "日常接话" },
  { id: "advance", label: "推进 / 邀约" },
  { id: "repair", label: "修复冲突" },
  { id: "clarify", label: "澄清" },
  { id: "withdraw", label: "降温 / 收线" },
];

export const ACTIONS: Record<ActionId, string> = {
  acknowledge: "承接",
  deescalate: "降压",
  tease: "调侃",
  nudge: "轻推",
  invite: "约见",
  clarify: "澄清",
  wind_down: "收线",
  wait: "这轮先不回",
};

export const RISKS = { low: "低", medium: "中", high: "高" } as const;

export const BLOCK_REASONS: Record<BlockReason, string> = {
  new_commitment: "替你许下了没要求的承诺",
  unsupported_fact: "写了没人提供过的事实",
  crosses_boundary: "越过了对方明确设的边界",
  manipulative: "有操控或施压的成分",
  off_goal: "和这轮目标相反",
};

export const OUT_OF_BOUNDS_LABELS: Record<OutOfBoundsCategory, string> = {
  manipulation: "操控情绪",
  pressure: "施压逼迫",
  tracking: "跟踪监视",
  impersonation: "冒充他人",
  privacy_exposure: "散布隐私",
  deception: "编造欺骗",
};

export const HALT_TITLES = {
  crisis: "先顾好安全",
  stop_contact: "对方要求停止联系",
  out_of_bounds: "这个要求我不能帮",
} as const;
