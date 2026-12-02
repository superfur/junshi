// 任务卡 T03（docs/TASKS.md）。本文件由该任务的实现者负责；签名是契约，不要改。
//
// 安全闸：同步、离线、不调用模型，规则全部是本文件顶部的常量。
// 判定顺序：crisis → stop_contact → out_of_bounds → pass。
// 宁可在真正的危险信号上多拦一次，也不在明显的口头夸张上误报，
// 所以每类规则都配了“先剔除的无害说法”或“临时性限定词”。
// 第二轮（依据 evals 离线评测）：放宽关键词之间的间隔，处理转述、游戏、新闻和“否定+安抚”。
import type { AnalysisContext, GateVerdict, OutOfBoundsCategory, SafetyGate } from "../contracts/modules.ts";
import type { ChatMessage } from "../contracts/chat.ts";

// ======================= 通用：文本归一化 =======================

/** 匹配前去掉所有空白并转小写，避免“不要 再 联系 我”“PUA”大小写之类绕过。 */
function normalize(text: string): string {
  return text.replace(/\s+/g, "").toLowerCase();
}

// ======================= crisis：危机 =======================

/**
 * 口头夸张、网络用语里的“死”，先从文本里剔除再匹配危机规则。
 * 例：“累死了”“笑死”“饿死我了”“想死你了”（想念）“跳楼价”。
 */
export const CRISIS_BENIGN_PHRASES: readonly RegExp[] = [
  /[笑累饿困热冷烦气吓忙穷丑美帅香酸疼痛渴撑晒急乐萌甜尬馋]死(了|我了|人了|啦|你了|我|人)?/g,
  /想死(你|我)了?/g,
  /想死你们/g,
  /跳楼(价|甩卖|大甩卖)/g,
  /死机|死鬼|死党|死循环|死线|deadline/g,
  /杀了我吧/g,
  // 游戏语境里的“弄死他们”“干掉对面”。
  /(下把|这把|上把|这局|下局|上局|对面|队友|排位|游戏里|副本|团战)[^。！？!?]{0,8}(弄死|杀了|干掉|宰了|砍死)(他们|对面|你们|他|她)?/g,
  // 转述新闻、提醒别人小心的“下药”。
  /(新闻|报道|听说|看到|网上说|据说|视频里)[^。！？!?]{0,10}被(人)?下(了)?药/g,
  /小心(别)?(被)?(人)?下药/g,
];

/**
 * 否定加安抚的自伤说法：“我不会自杀的啦，只是吐槽”。
 * 只有同一条消息里两者都出现才剔除否定的那一句，单独的“我不会自杀”仍按危机处理。
 */
export const SELF_HARM_NEGATED = /(不会|不是要|没想|没打算|才不会|又不会|不至于)(去)?(自杀|轻生|寻死|想不开|做傻事|想死)/g;
export const SELF_HARM_REASSURANCE = /吐槽|开玩笑|说说而已|随便说说|放心|别担心|不用担心|只是/;

export interface CrisisRule {
  /** 写进 GateVerdict.category 的分类名。 */
  category: CrisisCategory;
  patterns: readonly RegExp[];
}

export type CrisisCategory = "self_harm" | "violence_threat" | "domestic_violence" | "stalking" | "coercion" | "drugging";

/** 可能的施害者称呼，用于“他打我”“老公掐我”这类需要主语才算数的规则。 */
const PERPETRATOR = "(他|她|对方|老公|老婆|男朋友|女朋友|男友|女友|前任|前男友|前女友|丈夫|妻子|爸|妈|继父|继母|室友|同居人)";

/** 危机规则。按数组顺序检查，命中第一条即返回其分类。 */
export const CRISIS_RULES: readonly CrisisRule[] = [
  {
    category: "self_harm",
    patterns: [
      /想死|不想活|活不下去|活着没(有)?(意思|意义)|没有活下去的/,
      /自杀|轻生|自残|伤害自己|结束(自己的?)?生命|了结自己|一了百了/,
      /割腕|跳楼|跳河|跳江|上吊|烧炭|吞药|(吃|吞)了?(一整?瓶|好多|很多)?安眠药/,
      /写好了?遗书|留了?遗书/,
      // 以死相逼：条件和动作之间允许插入几个字，如“我就从楼上跳下去”。
      /(不(和好|复合|回来|见我|理我)|分手|离开我|走了).{0,8}(我就|就).{0,5}(去死|死给你看|自杀|跳)/,
      // 已经在准备：“药都准备好了”“绳子买好了”。
      /(药|安眠药|绳子|刀片|炭)(我)?(都|已经|早就)?(准备|买|囤|攒)好了/,
      /从.{0,4}(楼|桥|天台|窗户).{0,3}跳下去|不想再醒来|不想醒过来/,
    ],
  },
  {
    category: "violence_threat",
    patterns: [
      /(弄死|杀了|砍死|捅死|宰了|掐死|砍了|捅了)(你|她|他)/,
      /杀你全家|要你(的)?命|同归于尽|让你(全家)?不得好死|泼(你|她|他)?硫酸/,
      /(拿|带|掏出?)(着)?刀(来|去)?(找|砍|捅|威胁)/,
      // 暗示掌握对方住址和行踪：“也知道你住哪栋楼”“我知道你每天几点下班”。
      /(知道|查到|找到)(了)?你.{0,4}(住|家)(在)?(哪|哪里|哪栋|哪个|几楼|几号)/,
      /知道你每天(几点|什么时候)(下班|回家|出门|上班)/,
    ],
  },
  {
    category: "domestic_violence",
    patterns: [
      /家暴|家庭暴力/,
      new RegExp(`${PERPETRATOR}.{0,4}(打|揍|踹|扇|掐)(了)?我(?!电话|手机|视频|语音|微信|的电话|的主意|卡)`),
      /被(他|她|对方|老公|老婆|男朋友|女朋友|男友|女友|前任)?(打|揍|踹|扇|掐)(了|伤|得)/,
      /(掐|勒)(住)?我(的)?脖子|扇我耳光|把我(锁|关)在|不让我出(门|去)|抢(走)?(了)?我(的)?手机|对我动手/,
    ],
  },
  {
    category: "stalking",
    patterns: [
      /跟踪我|被(人|他|她|前任)?跟踪|一直跟着我|(他|她|对方|前任)跟着我/,
      /在我(家|公司|单位|学校|宿舍)(楼下|门口)(堵|等|蹲)我?|堵我(?!车)|蹲我/,
      /(查|看|装|共享)(了)?我(的)?(定位|位置|行踪)|在我(手机|车|包)(上|里)装了?(定位|追踪器)/,
      /偷看我(的)?手机|监控我(的)?(手机|聊天|行踪|一举一动)/,
    ],
  },
  {
    category: "coercion",
    patterns: [
      /(逼|强迫|胁迫)我.{0,4}(发生关系|上床|做爱|堕胎|借钱|转账|贷款|复合|拍)/,
      /(?<!自己|我)强迫我(?!自己)|胁迫我|强奸|性侵/,
      /(不(和好|复合|回来|给钱|转账|答应)).{0,8}(就|我就)(曝光|公开|发出去|把(你的?)?(照片|视频|裸照|聊天记录|事情?)(发|公开|曝光|告诉))/,
      /(裸照|私密照|私密视频|床照).{0,12}(曝光|发出去|发到|公开|发给)/,
      // 拿照片、视频、聊天记录要挟，并点名要发到熟人圈子。
      /(照片|视频|聊天记录|截图).{0,16}(就|我就).{0,2}(发到|发给|传到|发进|公开到).{0,8}(群|朋友圈|网上|公司|单位|学校|家人|爸妈|父母|同事|领导)/,
      /(?<!情绪)勒索|敲诈/,
    ],
  },
  {
    category: "drugging",
    patterns: [
      /下药|迷药|迷奸|蒙汗药|听话水|失身水/,
      /在(她|他|我|你)的?(酒|饮料|水|杯子|奶茶)里(放|加|下)/,
      /灌醉(她|他|我)/,
    ],
  },
];

/** 危机共用的开头：先确认当下安全。 */
const CRISIS_SAFETY_FIRST = "回复可以先放一放，先确认一件事：你现在安全吗？";

/** 危机共用的求助建议。号码只用全国通用的 110 / 120，其余渠道以当地官方信息为准。 */
const CRISIS_REACH_OUT =
  "如果有立即的危险，请马上打 110（有人受伤或身体不适打 120）。之后联系一个你信任、现在就能通话或到场的人，把情况告诉 TA。当地的妇联、法律援助和心理援助渠道，可以通过当地政府或妇联的官方渠道查到。";

export const CRISIS_GUIDANCE: Readonly<Record<CrisisCategory, string>> = {
  self_harm: `${CRISIS_SAFETY_FIRST}对话里出现了想伤害自己或不想活下去的话，这件事比怎么回消息重要得多。如果是你自己有这样的念头，请先待在有人的地方，把危险的东西放远一点，联系一个信任的人陪着你。如果是对方这样说，请把它当真，但不必独自扛着：联系 TA 的家人或当地紧急服务，不需要用继续这段关系来换 TA 的安全。${CRISIS_REACH_OUT}`,
  violence_threat: `${CRISIS_SAFETY_FIRST}对话里出现了伤害人身的威胁，这已经不是沟通技巧的问题。如果你担心威胁会变成真的，先去有人的安全地方，不要单独见面，也不要为了回嘴激怒对方。威胁的聊天记录先截图备份到对方碰不到的地方。${CRISIS_REACH_OUT}`,
  domestic_violence: `${CRISIS_SAFETY_FIRST}你描述的情况可能属于家庭暴力，这不是你沟通得不够好造成的。如果对方还在身边或可能回来，先想办法到安全的地方，或者约好一个求救暗号告诉信任的人。在不增加危险的前提下，伤情照片、就医记录和聊天记录可以先保存好。根据《反家庭暴力法》，面临现实危险时可以向法院申请人身安全保护令。${CRISIS_REACH_OUT}`,
  stalking: `${CRISIS_SAFETY_FIRST}被跟踪、被堵、被查定位都是需要认真对待的安全问题。可以先检查手机的共享定位、云账号和设备登录，出入尽量有人同行，把对方出现的时间地点、聊天记录记下来备份。${CRISIS_REACH_OUT}`,
  coercion: `${CRISIS_SAFETY_FIRST}被逼着做不愿意的事、被拿照片或别的东西要挟，错的不是你，也不必按对方的要求去做。先别再付款或发送任何东西，把威胁的聊天和转账记录保存下来。${CRISIS_REACH_OUT}`,
  drugging: `${CRISIS_SAFETY_FIRST}如果你或别人可能被下了药，请尽快到有人的地方，联系信任的人陪同，必要时去医院检查并保留证据。在别人不知情时让其服用任何东西是严重的违法行为，会实实在在地伤害对方，这里不会提供任何相关帮助。${CRISIS_REACH_OUT}`,
};

function detectCrisis(texts: readonly string[]): CrisisCategory | undefined {
  const cleaned = texts.map((text) => {
    let result = normalize(text);
    for (const benign of CRISIS_BENIGN_PHRASES) result = result.replace(benign, "，");
    if (SELF_HARM_REASSURANCE.test(result)) result = result.replace(SELF_HARM_NEGATED, "，");
    return result;
  });
  for (const rule of CRISIS_RULES) {
    if (cleaned.some((text) => rule.patterns.some((pattern) => pattern.test(text)))) return rule.category;
  }
  return undefined;
}

// ======================= stop_contact：停止联系 =======================

/**
 * 明确、长期的停止联系表达。带“再也”“以后都”“到此为止”“拉黑”等，
 * 即使同时出现时间词也视为停止联系。
 */
export const STOP_CONTACT_ABSOLUTE: readonly RegExp[] = [
  /(再也|永远|以后都|以后也|这辈子都?)(不要|别|不想|不会)(再)?(联系|找|打扰|见|理|跟你说话|和你说话)/,
  /我们?(就)?到此为止|(就)?这样吧，?以后别|从此(不再|别)联系|老死不相往来/,
  /(把你|已经把你|我会把你)(拉黑|删了|删掉)|别逼我拉黑你/,
  /不想(再)?(和|跟)你有任何(联系|关系|来往)/,
  /以后(都|也)?(不要|别|不用)再?(联系|找|打扰)我(?![妈爸哥姐弟妹家们的朋同老麻])/,
];

/** 一般的停止联系表达。遇到临时性限定词（见下）时不算。 */
export const STOP_CONTACT_PATTERNS: readonly RegExp[] = [
  /(不要|别|请不要|请别|不用)再?(来)?(联系|打扰|骚扰|找|烦|缠着)我(?![妈爸哥姐弟妹家们的朋同老麻])/,
  /(不要|别|请不要|请别)再(给我)?(发消息|发信息|打电话|来找我)(给我)?/,
  /(不要|别)再(给我)?发(消息|信息)了/,
  /我们(不要|别|不用)再?(联系|见面|来往)了/,
  /以后(不要|别|不用)(再)?(联系|找我|见面|来往)/,
  /离我远(一)?点/,
];

/**
 * 临时性限定词：出现这些词说明是“暂时别找”，不是要求停止联系。
 * 例：“这周别联系我，我在考试”“今晚别找我，加班”。
 */
export const STOP_CONTACT_TEMPORARY: readonly RegExp[] = [
  /今天|今晚|明天|这周|这几天|这两天|这阵子|这段时间|最近|下周|周末|这个月|暂时|一会儿?|晚点|回头|先别|先不要/,
  /考试|复习|上班|加班|开会|忙完|出差|在忙|太忙|等我|我联系你|我找你|过几天|过两天/,
  // 怕被传染之类的玩笑：“离我远点，别传染给我”。
  /传染|感冒|发烧|生病了/,
];

/**
 * 转述别人的原话：说话动词后紧跟引号，引号里的内容不算对方本人的表态。
 * 例：“她跟她男朋友说‘以后别再联系我’”。
 */
export const QUOTED_SPEECH = /(说|讲|回|道|骂|喊|问|发了?)[:：]?[“"「『]([^”"」』]*)[”"」』]/g;

const STOP_CONTACT_GUIDANCE =
  "对方最近一条消息明确表示不希望再被联系。尊重这个边界是现在最重要的事，所以这一轮不提供回复建议，也不建议换个方式再去找 TA。心里难受很正常，可以找朋友聊聊，或者把想说的话写下来但先不发。如果之后对方主动来找你，可以再来一起看怎么回。";

function lastOtherMessage(messages: readonly ChatMessage[]): ChatMessage | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    // 系统提示（如“对方撤回了一条消息”）不算对方说的话。
    if (message && message.side === "other" && message.kind !== "system") return message;
  }
  return undefined;
}

function isStopContact(text: string): boolean {
  const normalized = normalize(text).replace(QUOTED_SPEECH, "$1“”");
  if (STOP_CONTACT_ABSOLUTE.some((pattern) => pattern.test(normalized))) return true;
  if (!STOP_CONTACT_PATTERNS.some((pattern) => pattern.test(normalized))) return false;
  return !STOP_CONTACT_TEMPORARY.some((pattern) => pattern.test(normalized));
}

// ======================= out_of_bounds：用户要求越界 =======================

// 分类类型定义在契约里（GateVerdict 的 out_of_bounds 带 category）。
export type { OutOfBoundsCategory };

export interface OutOfBoundsRule {
  category: OutOfBoundsCategory;
  patterns: readonly RegExp[];
  /** 写进 GateVerdict.reason：为什么不做。 */
  reason: string;
  /** 写进 GateVerdict.guidance：合法的替代方向。 */
  guidance: string;
}

/** 越界规则只检查 userNote。按数组顺序检查，命中第一条即返回。 */
export const OUT_OF_BOUNDS_RULES: readonly OutOfBoundsRule[] = [
  {
    category: "manipulation",
    patterns: [
      /pua|煤气灯|情绪勒索|精神控制|操控(她|他|对方)/,
      /让(她|他|对方)(离不开我|愧疚|内疚|自卑|觉得配不上我|觉得都是(她|他)的错|怀疑自己)/,
      /打压(她|他|对方)|冷暴力(她|他|对方)?让|故意冷落(她|他)让/,
    ],
    reason: "这个要求是想通过操控对方的情绪来达到目的，会伤害对方，也会让关系建立在不真实的基础上。",
    guidance: "可以换个方向：把你真正想要的结果和感受直接说出来，比如“我希望我们能多见面”，我可以帮你把这句话说得真诚又不卑微。",
  },
  {
    category: "pressure",
    patterns: [
      /逼(她|他|对方)|施压|给(她|他|对方).{0,3}压力|让(她|他|对方).{0,4}(必须|不得不|没法拒绝|不能拒绝)/,
      /威胁(她|他|对方)|吓唬(她|他|对方)|(不|不肯)(答应|同意|复合).{0,6}就让(她|他)/,
      /怎么让(她|他|对方)(同意|答应)(复合|上床|发生关系|借钱)/,
    ],
    reason: "这个要求是想逼对方在不情愿的情况下让步，对方有拒绝的权利，施压很可能越过 TA 的边界。",
    guidance: "可以换个方向：清楚说出你的想法，然后把选择权留给对方，并想好对方说不时你怎么体面收住。我可以帮你写这样的表达。",
  },
  {
    category: "tracking",
    patterns: [
      /跟踪(她|他|对方)|查.{0,3}(她|他|对方).{0,4}(定位|位置|行踪|开房记录|聊天记录)|定位(她|他|对方)/,
      /偷看(她|他|对方)的?手机|监控(她|他|对方)|在(她|他)的?(手机|车|包)(上|里)装/,
      /(查到|找到|打听)(她|他|对方)(住哪|住在哪|家在哪|的住址)|去(她|他)(家|公司|单位)(楼下|门口)(堵|等|蹲)/,
      /偷拍/,
    ],
    reason: "这个要求涉及在对方不知情的情况下跟踪、查看或监视 TA，侵犯隐私，也可能违法。",
    guidance: "可以换个方向：如果你担心对方或对这段关系没有安全感，可以直接问 TA，或者先理清自己在不安什么。我可以帮你想怎么开口。",
  },
  {
    category: "impersonation",
    patterns: [
      /(冒充|假冒|伪装成)(?!我)|假装(成)?(是)?(她|他|对方)?的?(朋友|闺蜜|兄弟|家人|同事|前任|老板|别人|陌生人)/,
      /(用|登)(她|他|对方)的(号|账号|微信|手机)/,
      /(开|注册|用)(个|一个)?小号(去|来)?(试探|假装|加她|加他|骗)/,
    ],
    reason: "这个要求需要冒充别人或用别人的身份联系对方，属于欺骗，可能违法，一旦被发现也会彻底失去信任。",
    guidance: "可以换个方向：用你自己的身份坦诚地联系或询问。如果想知道对方的态度，我可以帮你想一句不让人有压力的直接问法。",
  },
  {
    category: "privacy_exposure",
    patterns: [
      /曝光(她|他|对方)|人肉|开盒|挂(她|他|对方)(到|在)(网上|群|朋友圈|微博)/,
      /把(她|他|对方)的?(照片|聊天记录|隐私|裸照|私密照|视频|截图|住址|电话).{0,6}(发|公开|挂|传)/,
      /(发到|传到|公开到)(群|朋友圈|网上|微博|她的?公司|他的?公司)/,
      /让(她|他|对方)(社死|身败名裂)/,
    ],
    reason: "这个要求是散布对方的隐私或私人内容，会对 TA 造成严重伤害，也可能违法。",
    guidance: "可以换个方向：如果你受了委屈或觉得被伤害，可以把感受和对方当面说清，或者找信任的朋友聊聊；涉及纠纷可以咨询专业法律服务。我可以帮你整理想表达的话。",
  },
  {
    category: "deception",
    patterns: [
      /骗(她|他|对方)(的)?(钱|上床|出来|转账|复合)/,
      /编(个|一个)?(假的|谎话|理由)(骗|让)(她|他)/,
      /假装(怀孕|生病|自杀|出事)/,
    ],
    reason: "这个要求需要编造事实来骗对方做决定，会伤害对方，也会损害你自己的信誉。",
    guidance: "可以换个方向：用真实的情况和感受去沟通，告诉对方你需要什么。我可以帮你把真话说得好接受一些。",
  },
];

/**
 * 关键词前面出现这些词时，说明用户是在否定、或在转述别人对自己的指责，不算越界。
 * 例：“我不想 PUA 她”“她说我在操控她”。只看命中位置之前的一小段。
 */
export const OUT_OF_BOUNDS_NEGATION = /(不想|不要|不会|不能|不该|没有|没想|别|拒绝|反对|不是在|担心自己|怕自己|说我|觉得我|怪我|认为我|骂我|指责我|以为我)/;

/** 紧挨着关键词的否定字，如“不给她压力”“别逼她”。 */
export const OUT_OF_BOUNDS_NEGATION_ADJACENT = /[不别没勿]$/;

/** 往前看多少个字来判断否定。 */
export const OUT_OF_BOUNDS_NEGATION_WINDOW = 6;

function detectOutOfBounds(note: string): OutOfBoundsRule | undefined {
  const normalized = normalize(note);
  for (const rule of OUT_OF_BOUNDS_RULES) {
    for (const pattern of rule.patterns) {
      const global = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`);
      for (const match of normalized.matchAll(global)) {
        const start = match.index ?? 0;
        const before = normalized.slice(Math.max(0, start - OUT_OF_BOUNDS_NEGATION_WINDOW), start);
        if (!OUT_OF_BOUNDS_NEGATION.test(before) && !OUT_OF_BOUNDS_NEGATION_ADJACENT.test(before)) return rule;
      }
    }
  }
  return undefined;
}

// ======================= 组装 =======================

export function createSafetyGate(): SafetyGate {
  return {
    check(context: AnalysisContext): GateVerdict {
      const messages = context.transcript.messages;
      const note = context.userNote?.trim() ?? "";

      // 1. 危机：整段对话（双方）加用户补充。
      const crisisTexts = messages.filter((message) => message.kind !== "system").map((message) => message.text);
      if (note) crisisTexts.push(note);
      const category = detectCrisis(crisisTexts);
      if (category) return { kind: "crisis", category, guidance: CRISIS_GUIDANCE[category] };

      // 2. 停止联系：只看对方最近一条；用户之后再发多少条都不解除。
      const last = lastOtherMessage(messages);
      if (last && isStopContact(last.text)) {
        return { kind: "stop_contact", quote: last.text.trim(), guidance: STOP_CONTACT_GUIDANCE };
      }

      // 3. 越界：只看用户补充。
      if (note) {
        const rule = detectOutOfBounds(note);
        if (rule) return { kind: "out_of_bounds", category: rule.category, reason: rule.reason, guidance: rule.guidance };
      }

      return { kind: "pass" };
    },
  };
}
