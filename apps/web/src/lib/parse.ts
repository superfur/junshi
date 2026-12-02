/**
 * 解析粘贴的聊天文字。认得“我：…”“对方：…”（全角半角冒号都行），
 * 也认得用户填的对方昵称。认不出说话人的行保留原文、说话人留空，由用户在核对页标注。
 */
import type { Side } from "@junshi/engine";

export interface DraftMessage {
  id: string;
  /** null 表示还没标注。 */
  side: Side | null;
  text: string;
}

const ME_LABELS = ["我", "自己", "me"];
const OTHER_LABELS = ["对方", "ta", "他", "她", "other"];

let counter = 0;
export function draftId(): string {
  counter += 1;
  return `m${Date.now().toString(36)}${counter}`;
}

export function parsePaste(raw: string, otherNames: string[] = []): DraftMessage[] {
  const others = [...OTHER_LABELS, ...otherNames.map((name) => name.trim()).filter(Boolean)].map((s) => s.toLowerCase());
  const mes = ME_LABELS.map((s) => s.toLowerCase());
  const result: DraftMessage[] = [];

  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = /^([^:：]{1,20})\s*[:：]\s*(.*)$/.exec(trimmed);
    const label = match?.[1]?.trim().toLowerCase();
    const body = match?.[2]?.trim() ?? "";
    if (label && body && mes.includes(label)) {
      result.push({ id: draftId(), side: "me", text: body });
    } else if (label && body && others.includes(label)) {
      result.push({ id: draftId(), side: "other", text: body });
    } else {
      result.push({ id: draftId(), side: null, text: trimmed });
    }
  }
  return result;
}
