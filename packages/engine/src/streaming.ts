/**
 * 流式输出的公共工具：把模型还没写完的 JSON 尽量解析出来，供界面边生成边显示。
 *
 * 这里的结果只用于“生成中”的展示，不做任何校验、不进入后续环节；
 * 最终结果仍以网关返回的完整 JSON 为准，按各模块原有规则校验。
 */

/** 最多回退几次；正常输出几十次以内就能找到可解析的前缀。 */
const MAX_CUTS = 64;

/**
 * 解析可能被截断的 JSON 文本：补齐未闭合的字符串、数组和对象；
 * 补齐后仍不合法（例如停在半个键名、半个数字上）就往前退到上一个分隔处再试。
 * 实在解析不出来返回 undefined。
 */
export function parsePartialJson(raw: string): unknown {
  const start = raw.search(/[{[]/);
  if (start < 0) return undefined;
  // 去掉模型可能包上的代码围栏结尾。
  let text = raw.slice(start).replace(/```\s*$/, "");

  for (let cut = 0; cut < MAX_CUTS && text.length > 0; cut++) {
    const value = tryClose(text);
    if (value !== undefined) return value;
    const next = lastBoundary(text);
    if (next < 0) return undefined;
    text = text.slice(0, next);
  }
  return undefined;
}

/** 补齐括号和引号后尝试解析。 */
function tryClose(text: string): unknown {
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  for (const ch of text) {
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") stack.push("}");
    else if (ch === "[") stack.push("]");
    else if (ch === "}" || ch === "]") stack.pop();
  }
  let body = text;
  if (inString) {
    // 停在转义符上时去掉它，否则补上的引号会被转义掉。
    if (escaped) body = body.slice(0, -1);
    body += '"';
  }
  // 结尾的逗号或冒号补齐后一定不合法，交给回退处理。
  const closed = body.replace(/\s+$/, "") + stack.reverse().join("");
  try {
    return JSON.parse(closed);
  } catch {
    return undefined;
  }
}

/**
 * 回退位置：最后一个逗号之前，或最后一个左括号之后（保留括号本身）。
 * 不区分是否在字符串里：落在字符串中间时，tryClose 会把它当作半截字符串补齐，展示上可以接受。
 */
function lastBoundary(text: string): number {
  for (let i = text.length - 1; i >= 0; i--) {
    const ch = text[i];
    if (ch === ",") return i;
    if ((ch === "{" || ch === "[") && i < text.length - 1) return i + 1;
  }
  return -1;
}

// ---------- 把半截 JSON 里的字段安全地取出来 ----------

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 非空字符串才返回。 */
export function pickText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

/** 字符串数组：只保留非空字符串项。不是数组返回 undefined。 */
export function pickTextList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter((item): item is string => typeof item === "string" && item.trim() !== "");
}

/** 枚举值：必须完整匹配，半截的不要。 */
export function pickEnum<T extends string>(value: unknown, allowed: readonly T[]): T | undefined {
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : undefined;
}

/** 半截的候选数组：每项只取 text / reason / tradeoff 里已有的字符串，没有 text 的项跳过。 */
export function pickCandidates(value: unknown): Array<{ text?: string; reason?: string; tradeoff?: string }> | undefined {
  if (!Array.isArray(value)) return undefined;
  return value
    .filter(isRecord)
    .map((item) => compact({ text: pickText(item.text), reason: pickText(item.reason), tradeoff: pickText(item.tradeoff) }))
    .filter((item) => item.text !== undefined);
}

/** 只保留有值的字段，避免 exactOptionalPropertyTypes 下出现显式 undefined。 */
export function compact<T extends Record<string, unknown>>(value: T): { [K in keyof T]?: Exclude<T[K], undefined> } {
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) if (item !== undefined) out[key] = item;
  return out as { [K in keyof T]?: Exclude<T[K], undefined> };
}

/**
 * 包一层：把网关的累计文字转成半截 JSON 再交给 map，map 返回 undefined 时不回调；
 * 内容和上次一样时也不回调，减少界面重绘。回调里抛错一律吞掉。
 */
export function partialJsonListener<T>(
  onPartial: ((partial: T) => void) | undefined,
  map: (json: unknown) => T | undefined,
): ((textSoFar: string) => void) | undefined {
  if (!onPartial) return undefined;
  let last = "";
  return (textSoFar) => {
    const json = parsePartialJson(textSoFar);
    if (json === undefined) return;
    const partial = map(json);
    if (partial === undefined) return;
    const key = JSON.stringify(partial);
    if (key === last) return;
    last = key;
    safeNotify(onPartial, partial);
  };
}

/** 调用界面给的回调；回调抛错一律吞掉，不影响流水线。 */
export function safeNotify<T>(listener: ((value: T) => void) | undefined, value: T): void {
  if (!listener) return;
  try {
    listener(value);
  } catch {
    // 界面回调出错不能拖垮分析本身。
  }
}
