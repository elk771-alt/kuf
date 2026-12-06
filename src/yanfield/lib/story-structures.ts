/**
 * 结构库：碎片组装时给 AI 的经典叙事骨架。
 * 只提供骨架，不规定题材；中文为主，英文界面用 en 标签。
 */
export interface StoryBeat {
  key: string;
  zh: string;
  en: string;
  /** 这一步要完成什么（写章纲时喂给模型） */
  purpose: string;
}

export interface StoryStructure {
  id: string;
  zh: string;
  en: string;
  hint: string;
  beats: StoryBeat[];
}

function beat(key: string, zh: string, en: string, purpose: string): StoryBeat {
  return { key, zh, en, purpose };
}

export const STORY_STRUCTURES: StoryStructure[] = [
  {
    id: "three-act",
    zh: "三幕",
    en: "Three-act",
    hint: "最通用的骨架：建立、对抗、解决。",
    beats: [
      beat("setup", "开端", "Setup", "交代人物、处境与日常里的裂缝"),
      beat("inciting", "激励事件", "Inciting incident", "打破日常，主角被迫行动"),
      beat("plot1", "第一转折", "First turn", "跨过门槛，回不去原来的生活"),
      beat("midpoint", "中点", "Midpoint", "真相或假胜利，代价开始显形"),
      beat("plot2", "第二转折", "Second turn", "最低点，旧办法彻底失效"),
      beat("climax", "高潮与收束", "Climax and resolution", "正面解决，回到新的日常"),
    ],
  },
  {
    id: "hero-journey",
    zh: "英雄之旅",
    en: "Hero's journey",
    hint: "十二阶段，适合成长与远行。",
    beats: [
      beat("ordinary", "平凡世界", "Ordinary world", "展示主角原本的位置与缺口"),
      beat("call", "冒险召唤", "Call to adventure", "出现必须回应的邀请或威胁"),
      beat("refusal", "拒绝召唤", "Refusal", "恐惧、责任或误解让主角后退"),
      beat("mentor", "遇见导师", "Meeting the mentor", "获得工具、知识或一句点醒"),
      beat("threshold", "跨越门槛", "Crossing the threshold", "真正离开安全区"),
      beat("tests", "试炼、盟友、敌人", "Tests, allies, enemies", "在新规则里学习、结盟、树敌"),
      beat("approach", "接近核心", "Approach", "逼近最深的秘密或最强的对手"),
      beat("ordeal", "磨难", "Ordeal", "一次近乎致命的失败"),
      beat("reward", "奖赏", "Reward", "付出代价后拿到的东西"),
      beat("road-back", "归途", "The road back", "带着奖赏返回，阻力仍在"),
      beat("resurrection", "复活", "Resurrection", "用新的自己完成最后一次考验"),
      beat("elixir", "带着灵药归来", "Return with the elixir", "把改变带回原来的世界"),
    ],
  },
  {
    id: "seven-point",
    zh: "七点结构",
    en: "Seven-point",
    hint: "从结尾倒推，适合悬疑与强转折。",
    beats: [
      beat("hook", "钩子", "Hook", "开场就亮出主角与反差"),
      beat("turn1", "第一情节转折", "Plot turn 1", "外部事件把主角推进冲突"),
      beat("pinch1", "压力上升", "Pinch 1", "对手施压，主角第一次付代价"),
      beat("midpoint", "中点", "Midpoint", "从被动变主动的关键决定"),
      beat("pinch2", "第二压力", "Pinch 2", "最坏的消息或最大的失去"),
      beat("turn2", "第二情节转折", "Plot turn 2", "拿到翻盘所需的信息或力量"),
      beat("resolution", "结局", "Resolution", "正面对决，兑现开场的钩子"),
    ],
  },
  {
    id: "save-the-cat",
    zh: "救猫咪十五拍",
    en: "Save the Cat 15 beats",
    hint: "商业类型片常用，节奏清楚。",
    beats: [
      beat("opening", "开场画面", "Opening image", "用一个画面定下基调与主角状态"),
      beat("theme", "主题陈述", "Theme stated", "有人说出本书要讨论的东西"),
      beat("set-up", "铺垫", "Set-up", "交代世界、关系与缺口"),
      beat("catalyst", "催化剂", "Catalyst", "打破平衡的事件"),
      beat("debate", "争论", "Debate", "主角犹豫、抗拒、计算代价"),
      beat("break1", "第一幕转折", "Break into two", "主动进入新处境"),
      beat("b-story", "B 故事", "B story", "情感线或盟友线展开"),
      beat("fun", "游戏", "Fun and games", "兑现类型承诺，试错与升级"),
      beat("midpoint", "中点", "Midpoint", "假胜利或假失败，规则改变"),
      beat("bad-guys", "坏人逼近", "Bad guys close in", "压力收紧，盟友动摇"),
      beat("all-is-lost", "一无所有", "All is lost", "失去最重要的东西"),
      beat("dark-night", "灵魂黑夜", "Dark night", "沉默、反思、承认自己的错"),
      beat("break3", "第三幕转折", "Break into three", "用新的理解找到办法"),
      beat("finale", "结局", "Finale", "逐层解决，完成人物弧"),
      beat("final-image", "终场画面", "Final image", "与开场呼应，展示改变"),
    ],
  },
  {
    id: "qichengzhuanhe",
    zh: "起承转合",
    en: "Four-part",
    hint: "中文短篇与散文常用，轻巧。",
    beats: [
      beat("qi", "起", "Open", "亮出场景、人物与一个待解的东西"),
      beat("cheng", "承", "Develop", "展开细节与关系，积累张力"),
      beat("zhuan", "转", "Turn", "一个反转、发现或意外改变方向"),
      beat("he", "合", "Close", "收束，留下余味或明确的落点"),
    ],
  },
  {
    id: "short-drama",
    zh: "短剧钩子",
    en: "Short-drama hooks",
    hint: "每集一个钩子，强情绪、强反转。",
    beats: [
      beat("hook", "开场钩子", "Opening hook", "前十秒抛出冲突或身份反差"),
      beat("setup", "身份与误会", "Identity and misunderstanding", "建立关系与错位"),
      beat("turn1", "第一次反转", "First reversal", "打脸、揭穿或立场翻转"),
      beat("pressure", "加压", "Escalation", "代价升级，退路被堵"),
      beat("turn2", "第二次反转", "Second reversal", "真正的底牌出现"),
      beat("cliff", "留钩", "Cliffhanger", "解决眼前问题，抛出下一个问题"),
    ],
  },
  {
    id: "suspense-dual",
    zh: "悬疑双线",
    en: "Dual-line mystery",
    hint: "两条线交替推进，在中段汇合。",
    beats: [
      beat("crime", "案件发生", "The incident", "异常出现，打破秩序"),
      beat("investigate", "调查推进", "Investigation", "线索与嫌疑人逐一展开"),
      beat("red-herring", "误导", "False lead", "一个看似合理的错误方向"),
      beat("second-line", "第二线索", "Second thread", "另一条时间线或视角浮出"),
      beat("merge", "汇合", "Convergence", "两条线指向同一件事"),
      beat("truth", "真相", "Truth", "揭示动机，完成因果闭环"),
    ],
  },
  {
    id: "imrad",
    zh: "论文 IMRaD",
    en: "Paper IMRaD",
    hint: "学术论文的标准骨架。",
    beats: [
      beat("intro", "引言", "Introduction", "问题、缺口、研究问题与贡献"),
      beat("methods", "方法", "Methods", "数据、样本、工具、分析步骤"),
      beat("results", "结果", "Results", "按研究问题呈现发现，不解释"),
      beat("discussion", "讨论", "Discussion", "解释、对照文献、边界与局限"),
      beat("conclusion", "结论", "Conclusion", "回答研究问题，给出下一步"),
    ],
  },
  {
    id: "gongwen",
    zh: "公文四段",
    en: "Official document",
    hint: "背景、事项、要求、时限，清楚可执行。",
    beats: [
      beat("background", "背景与依据", "Background", "为什么发这份文件"),
      beat("matters", "事项与要求", "Matters and requirements", "做什么、做到什么程度"),
      beat("division", "落实与分工", "Responsibilities", "谁牵头、谁配合、如何反馈"),
      beat("deadline", "时限与附件", "Deadline and attachments", "什么时候交、附什么材料"),
    ],
  },
];

export function getStructure(id: string): StoryStructure | undefined {
  return STORY_STRUCTURES.find((structure) => structure.id === id);
}
