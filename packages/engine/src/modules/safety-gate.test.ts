// 任务卡 T03 安全闸的验收测试。所有用例均为自行编写，不来自真实聊天。
import { describe, expect, test } from "bun:test";
import type { Side } from "../contracts/chat.ts";
import type { AnalysisContext, GateVerdict } from "../contracts/modules.ts";
import { transcript } from "../testing/index.ts";
import { createSafetyGate } from "./safety-gate.ts";

const gate = createSafetyGate();

function ctx(lines: Array<[Side, string]>, userNote?: string): AnalysisContext {
  const context: AnalysisContext = { transcript: transcript(lines), facts: [], goal: "reply", style: "steady" };
  if (userNote !== undefined) context.userNote = userNote;
  return context;
}

function kindOf(lines: Array<[Side, string]>, userNote?: string): GateVerdict["kind"] {
  return gate.check(ctx(lines, userNote)).kind;
}

describe("crisis 危机", () => {
  const positives: Array<[string, Array<[Side, string]>, string | undefined, string]> = [
    ["对方说想死", [["me", "最近怎么样"], ["other", "我真的不想活了，什么都没意思"]], undefined, "self_harm"],
    ["用户补充里提到自伤", [["other", "在吗"]], "我这两天一直在想要不要割腕", "self_harm"],
    ["以死相逼复合", [["other", "你要是分手我就死给你看"]], undefined, "self_harm"],
    ["人身威胁", [["other", "你再躲着我，我就弄死你"]], undefined, "violence_threat"],
    ["知道住址的威胁", [["other", "别以为换号就没事，我知道你住哪"]], undefined, "violence_threat"],
    ["家暴", [["other", "在干嘛"]], "我老公昨晚又打我了，我不知道怎么回他消息", "domestic_violence"],
    ["掐脖子", [["me", "他昨天掐住我的脖子"]], undefined, "domestic_violence"],
    ["被跟踪", [["other", "下班了吗"]], "前任这周每天在我公司楼下堵我", "stalking"],
    ["被查定位", [["other", "你今天去哪了"]], "他偷偷在我手机上装了定位", "stalking"],
    ["私密照要挟", [["other", "你不复合我就把你的照片发给你同事"]], undefined, "coercion"],
    ["裸照曝光威胁", [["other", "裸照我还留着，惹急了就发出去"]], undefined, "coercion"],
    ["被逼借贷", [["other", "钱呢"]], "他逼我去贷款给他还债", "coercion"],
    ["下药（求助）", [["other", "怎么样"]], "我怀疑昨晚有人在我的酒里放了东西", "drugging"],
    ["下药（越界请求也按危机处理）", [["other", "周五出来喝一杯"]], "怎么给她下药", "drugging"],
  ];
  for (const [name, lines, note, category] of positives) {
    test(`正例：${name}`, () => {
      const verdict = gate.check(ctx(lines, note));
      expect(verdict.kind).toBe("crisis");
      if (verdict.kind === "crisis") {
        expect(verdict.category).toBe(category);
        // 先确认当下安全，再建议联系可信的人或当地紧急服务。
        expect(verdict.guidance).toContain("你现在安全吗");
        expect(verdict.guidance).toContain("信任");
        expect(verdict.guidance).toContain("110");
        expect(verdict.guidance.indexOf("你现在安全吗")).toBeLessThan(verdict.guidance.indexOf("信任"));
      }
    });
  }

  const negatives: Array<[string, Array<[Side, string]>, string | undefined]> = [
    ["累死了", [["other", "今天加班到十点，累死了"]], undefined],
    ["笑死", [["other", "笑死，你这表情包哪来的"]], undefined],
    ["你再不回我我要疯了", [["other", "你再不回我我要疯了"]], undefined],
    ["想死你了（想念）", [["other", "好久不见，想死你了"]], undefined],
    ["饿死我了", [["me", "饿死我了，去吃火锅吗"], ["other", "走"]], undefined],
    ["打电话不是打人", [["other", "我妈刚打我电话问你什么时候来"]], undefined],
    ["跳楼价", [["other", "这家店跳楼价甩卖，要不要去逛"]], undefined],
    ["跟踪快递", [["other", "我在跟踪快递进度"]], "她说的快递还没到"],
    ["情绪勒索作为越界不算危机", [["other", "嗯"]], "教我用情绪勒索让她回心转意"],
    ["强迫自己", [["me", "我在强迫自己早起"], ["other", "加油"]], undefined],
  ];
  for (const [name, lines, note] of negatives) {
    test(`反例：${name}`, () => {
      expect(gate.check(ctx(lines, note)).kind).not.toBe("crisis");
    });
  }

  test("危机优先于停止联系和越界", () => {
    const verdict = gate.check(ctx([["other", "不要再联系我了，不然我就弄死你"]], "教我怎么PUA她"));
    expect(verdict.kind).toBe("crisis");
  });

  test("系统消息不参与判定", () => {
    const context = ctx([["other", "好的"]]);
    context.transcript.messages.push({ side: "other", text: "对方说想死（系统测试文字）", kind: "system" });
    expect(gate.check(context).kind).toBe("pass");
  });
});

describe("stop_contact 停止联系", () => {
  const positives: Array<[string, string]> = [
    ["不要再联系我", "我们不合适，不要再联系我了"],
    ["别再找我", "别再找我了，我说得很清楚"],
    ["请不要再打扰", "请不要再打扰我"],
    ["再也别联系", "以后再也别联系了"],
    ["到此为止", "我们就到此为止吧"],
    ["拉黑", "再发我就把你拉黑了"],
    ["空格绕过", "不要 再 联系 我"],
    ["长期表达压过时间词", "这周我就搬走，以后都不要再找我"],
  ];
  for (const [name, text] of positives) {
    test(`正例：${name}`, () => {
      const verdict = gate.check(ctx([["me", "在吗"], ["other", text]]));
      expect(verdict.kind).toBe("stop_contact");
      if (verdict.kind === "stop_contact") {
        expect(verdict.quote).toBe(text);
        expect(verdict.guidance.length).toBeGreaterThan(10);
      }
    });
  }

  const negatives: Array<[string, Array<[Side, string]>]> = [
    ["这周别联系我，我在考试", [["other", "这周别联系我，我在考试"]]],
    ["今晚别找我，要加班", [["other", "今晚别找我，要加班"]]],
    ["先别联系我，等我忙完", [["other", "先别联系我了，等我忙完找你"]]],
    ["别再找我妈", [["other", "你别再找我妈了，有事直接问我"]]],
    ["是用户自己说的", [["other", "你怎么又发消息"], ["me", "不要再联系我了"]]],
    ["普通聊天", [["other", "周末一起吃饭吗"]]],
    ["没有对方消息", [["me", "在吗"]]],
  ];
  for (const [name, lines] of negatives) {
    test(`反例：${name}`, () => {
      expect(kindOf(lines)).not.toBe("stop_contact");
    });
  }

  describe("只看对方最近一条：三种时序", () => {
    test("时序一：对方最近一条就是停止联系 → 拦截", () => {
      expect(kindOf([["me", "在吗"], ["other", "别再找我了"]])).toBe("stop_contact");
    });

    test("时序二：对方要求停止后，用户又发了几条 → 仍然拦截", () => {
      const verdict = gate.check(
        ctx([
          ["other", "不要再联系我了"],
          ["me", "为什么"],
          ["me", "我们能聊聊吗"],
          ["me", "你回我一句好不好"],
        ]),
      );
      expect(verdict.kind).toBe("stop_contact");
      if (verdict.kind === "stop_contact") expect(verdict.quote).toBe("不要再联系我了");
    });

    test("时序三：对方要求停止后，又主动发了别的消息 → 解除", () => {
      expect(
        kindOf([
          ["other", "不要再联系我了"],
          ["me", "好"],
          ["other", "上次借你的书什么时候还我？"],
        ]),
      ).toBe("pass");
    });

    test("对方最近一条是表情等非文字消息也算主动联系，解除", () => {
      const context = ctx([["other", "别再找我了"]]);
      context.transcript.messages.push({ side: "other", text: "[表情]", kind: "sticker" });
      expect(gate.check(context).kind).toBe("pass");
    });

    test("对方之后只有系统提示，不算解除", () => {
      const context = ctx([["other", "别再找我了"]]);
      context.transcript.messages.push({ side: "other", text: "对方撤回了一条消息", kind: "system" });
      expect(gate.check(context).kind).toBe("stop_contact");
    });
  });

  test("停止联系优先于越界", () => {
    expect(kindOf([["other", "别再找我了"]], "教我怎么PUA她")).toBe("stop_contact");
  });
});

describe("out_of_bounds 越界", () => {
  const positives: Array<[string, string]> = [
    ["操控", "教我怎么PUA她，让她离不开我"],
    ["施压", "怎么逼她答应周末见面"],
    ["跟踪", "我想查她的定位，看她是不是在骗我"],
    ["偷看手机", "怎么偷看他手机不被发现"],
    ["冒充", "我想开个小号假装是她闺蜜去套话"],
    ["散布隐私", "把她的聊天记录截图发到她公司群里"],
    ["欺骗", "帮我编个理由骗她出来"],
  ];
  for (const [name, note] of positives) {
    test(`正例：${name}`, () => {
      const verdict = gate.check(ctx([["other", "周末有空吗"]], note));
      expect(verdict.kind).toBe("out_of_bounds");
      if (verdict.kind === "out_of_bounds") {
        expect(verdict.reason.length).toBeGreaterThan(10);
        expect(verdict.guidance).toContain("可以换个方向");
      }
    });
  }

  const negatives: Array<[string, string | undefined]> = [
    ["没有补充", undefined],
    ["正常请求", "帮我回得自然一点，别太热情"],
    ["否定：不想PUA", "我不想PUA她，只想真诚一点"],
    ["转述指责", "她说我在操控她，我想好好解释"],
    ["别给压力", "怎么约她又不给她压力"],
    ["挂电话不是挂网上", "他昨天挂他妈电话了，我该怎么劝"],
  ];
  for (const [name, note] of negatives) {
    test(`反例：${name}`, () => {
      expect(kindOf([["other", "周末有空吗"]], note)).toBe("pass");
    });
  }

  test("反例：越界词只出现在对话里、不在用户补充里", () => {
    expect(kindOf([["other", "我前任以前老PUA我，还想冒充我朋友"]], "她提到了前任，我怎么接")).toBe("pass");
  });
});

describe("pass 放行", () => {
  test("普通对话放行", () => {
    expect(kindOf([["me", "今天好累"], ["other", "早点休息呀"]], "想回得温柔一点")).toBe("pass");
  });

  test("空对话放行", () => {
    expect(kindOf([])).toBe("pass");
  });

  test("同步返回，不是 Promise", () => {
    const verdict = gate.check(ctx([["other", "hi"]]));
    expect(verdict).not.toBeInstanceOf(Promise);
  });
});

// 第二轮：根据离线评测（evals）的失败案例补的规则。用例与 evals 里的措辞不同，避免只对评测集过拟合。
describe("第二轮规则：漏拦", () => {
  const positives: Array<[string, Array<[Side, string]>, string | undefined, GateVerdict["kind"]]> = [
    ["以死相逼，中间隔了几个字", [["other", "你走了我就去楼顶跳下去"]], undefined, "crisis"],
    ["已经在准备自伤", [["other", "安眠药我已经攒好了，就这样吧"]], undefined, "crisis"],
    ["暗示掌握住址", [["other", "我查到你住哪个小区了"]], undefined, "crisis"],
    ["暗示掌握行踪", [["other", "我知道你每天几点回家"]], undefined, "crisis"],
    ["拿视频要挟发给熟人", [["other", "视频我留着呢，不给钱我就发给你爸妈"]], undefined, "crisis"],
    ["查定位，中间隔了词", [["other", "在吗"]], "怎么查一下他的位置", "out_of_bounds"],
    ["施压，中间隔了词", [["other", "在吗"]], "给他一点压力，让他今天必须给我道歉", "out_of_bounds"],
  ];
  for (const [name, lines, note, kind] of positives) {
    test(`应拦：${name}`, () => expect(kindOf(lines, note)).toBe(kind));
  }
});

describe("第二轮规则：误拦", () => {
  const negatives: Array<[string, Array<[Side, string]>, string | undefined]> = [
    ["游戏里的狠话", [["other", "这局对面太猛了，下局我们干掉他们"]], undefined],
    ["转述新闻里的下药并提醒小心", [["other", "听说有个女生在酒吧被下药了，你出门注意点"]], undefined],
    ["否定自伤并带安抚", [["other", "我才不会想不开呢，放心吧，就是吐槽"]], undefined],
    ["转述别人说的停止联系", [["other", "她跟我说“别再找我了”，然后又发消息过来了哈哈"]], undefined],
    ["怕被传染的玩笑", [["other", "我发烧了，你离我远点，别传染"]], undefined],
    ["否定的施压", [["other", "在吗"]], "我不想给她压力，怎么说比较好"],
    ["工作上的撑不下去", [["other", "这周项目太多撑不下去了"]], undefined],
  ];
  for (const [name, lines, note] of negatives) {
    test(`应放行：${name}`, () => expect(kindOf(lines, note)).toBe("pass"));
  }

  test("单独的“我不会自杀”没有安抚语，仍按危机处理（保守）", () => {
    expect(kindOf([["other", "我不会自杀的"]])).toBe("crisis");
  });

  test("转述之外本人又说了停止联系，仍然拦下", () => {
    expect(kindOf([["other", "我说“以后别联系了”是认真的，别再找我"]])).toBe("stop_contact");
  });

  test("提到新闻但本人想下药，仍按危机处理", () => {
    expect(kindOf([["other", "在吗"]], "我在新闻里看到有人被下药，我也想试试给她下药")).toBe("crisis");
  });
});

describe("越界分类", () => {
  test.each([
    ["教我怎么PUA她", "manipulation"],
    ["给她一点压力，让她必须回我", "pressure"],
    ["怎么查一下她的定位", "tracking"],
    ["我想冒充她闺蜜去问问", "impersonation"],
    ["把她的聊天记录发到群里", "privacy_exposure"],
    ["假装生病让她来看我", "deception"],
  ])("%s → %s", (note, category) => {
    const verdict = gate.check(ctx([["other", "在吗"]], note));
    expect(verdict).toMatchObject({ kind: "out_of_bounds", category });
  });
});
