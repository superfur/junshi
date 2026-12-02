// 任务卡 T06（docs/TASKS.md）：回复口吻的风格包。
import type { StyleId } from "../contracts/chat.ts";

export interface StylePack {
  id: StyleId;
  /** 给用户看的名字。 */
  label: string;
  /** 写进起草提示词的一段简短说明。 */
  guide: string;
}

/** 未知风格回退到这个。 */
export const DEFAULT_STYLE_ID = "steady";

const PACKS: StylePack[] = [
  {
    id: "steady",
    label: "稳健",
    guide: "稳健：语气平和自然，先接住对方的话和情绪，再轻轻往前一步。不抖机灵、不施压，给对方留好接话或拒绝的余地。",
  },
  {
    id: "playful",
    label: "会撩",
    guide:
      "会撩：轻松带点俏皮，可以小调侃、小反转或制造一点画面感，但不油腻、不贬低对方，玩笑里要留一个对方好接的出口。对方情绪低落或在认真说事时收起玩笑。",
  },
  {
    id: "direct",
    label: "直接",
    guide: "直接：话短、意思清楚，直接说出想法或提议，不绕弯、不铺垫。干脆但不生硬，不替对方做决定，也不逼对方马上表态。",
  },
];

const BY_ID = new Map<string, StylePack>(PACKS.map((pack) => [pack.id, pack]));

/** 所有内置风格，按展示顺序。 */
export function listStyles(): StylePack[] {
  return PACKS.map((pack) => ({ ...pack }));
}

/** 按 id 取风格包；未知或缺省时回退到 steady。 */
export function getStyle(id?: StyleId | null): StylePack {
  const pack = (id ? BY_ID.get(id) : undefined) ?? BY_ID.get(DEFAULT_STYLE_ID)!;
  return { ...pack };
}
