/** 诊断用：把识别出的消息和示例截图的标准答案比对（纯函数）。 */

export interface SampleMessage {
  side: "me" | "other" | null;
  text: string;
}

export interface SampleScore {
  total: number;
  /** 文字完全认对的条数。 */
  textOk: number;
  /** 文字认对、说话人也对的条数。 */
  sideOk: number;
  /** 标准答案里没有、却多认出来的条数。 */
  extra: number;
}

/** 空白和中英文标点的写法不算错。 */
function normalize(text: string): string {
  return text.replace(/\s/g, "").replace(/,/g, "，").replace(/!/g, "！").replace(/\?/g, "？");
}

export function scoreSample(expected: readonly SampleMessage[], got: readonly SampleMessage[]): SampleScore {
  const used = new Set<number>();
  let textOk = 0;
  let sideOk = 0;
  for (const want of expected) {
    const index = got.findIndex((item, i) => !used.has(i) && normalize(item.text) === normalize(want.text));
    if (index < 0) continue;
    used.add(index);
    textOk++;
    if (got[index]!.side === want.side) sideOk++;
  }
  return { total: expected.length, textOk, sideOk, extra: got.length - used.size };
}
