import { describe, expect, test } from "bun:test";
import { fillReply, type FillDeps } from "./fill.ts";
import type { NativeResult } from "./native.ts";

function setup(overrides: Partial<FillDeps> & { responses?: Record<string, NativeResult>; canRestore?: boolean } = {}) {
  const calls: string[][] = [];
  const timers: Array<() => Promise<void>> = [];
  const board = { text: "原来的剪贴板", restored: false, explained: 0 };
  const responses: Record<string, NativeResult> = {
    check: { ok: true, accessibility: true },
    paste: { ok: true, app: "微信" },
    ...overrides.responses,
  };
  const deps: FillDeps = {
    target: { windowId: 42, name: "聊天" },
    clipboard: {
      snapshot: async () => {
        if (overrides.canRestore === false) return undefined;
        const saved = board.text;
        return async () => {
          board.text = saved;
          board.restored = true;
        };
      },
      writeText: async (text) => {
        board.text = text;
      },
      readText: async () => board.text,
    },
    native: async (args) => {
      calls.push(args);
      return responses[args[0]!]!;
    },
    explainAccessibility: async () => {
      board.explained++;
    },
    later: (fn) => timers.push(fn),
    ...overrides,
  };
  return { deps, calls, timers, board };
}

describe("fillReply", () => {
  test("正常填入：粘贴到截取过的窗口，稍后恢复剪贴板", async () => {
    const { deps, calls, timers, board } = setup();
    expect(await fillReply("好呀", deps)).toEqual({ status: "filled", app: "微信" });
    expect(calls).toEqual([["check"], ["paste", "--window", "42"]]);
    expect(board.text).toBe("好呀");
    for (const fn of timers) await fn();
    expect(board.text).toBe("原来的剪贴板");
  });

  test("用户在恢复前又复制了别的，不覆盖", async () => {
    const { deps, timers, board } = setup();
    await fillReply("好呀", deps);
    board.text = "用户新复制的";
    for (const fn of timers) await fn();
    expect(board.text).toBe("用户新复制的");
    expect(board.restored).toBe(false);
  });

  test("没截取过窗口：只复制", async () => {
    const { deps, calls, board } = setup({ target: undefined });
    const result = await fillReply("好呀", deps);
    expect(result.status).toBe("copied");
    expect(calls).toEqual([]);
    expect(board.text).toBe("好呀");
  });

  test("没有辅助功能权限：说明用途、只复制、不粘贴", async () => {
    const { deps, calls, board } = setup({ responses: { check: { ok: true, accessibility: false } } });
    const result = await fillReply("好呀", deps);
    expect(result.status).toBe("copied");
    expect(board.explained).toBe(1);
    expect(calls).toEqual([["check"]]);
    expect(board.text).toBe("好呀");
  });

  test("切不到前台：留在剪贴板，不恢复", async () => {
    const { deps, timers, board } = setup({ responses: { paste: { ok: false, reason: "focus" } } });
    const result = await fillReply("好呀", deps);
    expect(result).toEqual({ status: "copied", message: "没能把聊天窗口切到前台，已复制，请自己粘贴。" });
    expect(timers).toHaveLength(0);
    expect(board.text).toBe("好呀");
  });

  test("系统拒绝模拟粘贴（Windows 上目标窗口以管理员身份运行）：留在剪贴板，不恢复", async () => {
    const { deps, timers, board } = setup({ responses: { paste: { ok: false, reason: "blocked" } } });
    const result = await fillReply("好呀", deps);
    expect(result.status).toBe("copied");
    expect(result.status === "copied" && result.message).toContain("管理员");
    expect(board.text).toBe("好呀");
    expect(timers).toHaveLength(0);
  });

  test("剪贴板有恢复不了的格式时不安排恢复", async () => {
    const { deps, timers } = setup({ canRestore: false });
    expect((await fillReply("好呀", deps)).status).toBe("filled");
    expect(timers).toHaveLength(0);
  });

  test("只发 check 和 paste，从不模拟发送", async () => {
    const { deps, calls } = setup();
    await fillReply("好呀", deps);
    expect(calls.flat().some((arg) => /enter|return|send/i.test(arg))).toBe(false);
  });
});
