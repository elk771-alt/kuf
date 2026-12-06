/**
 * 内置提示词预设与 Provider 预设。
 * 说明：预设模板中的 {{...}} 占位符由服务端上下文装配器替换。
 * 书架内置一本《故事》两章节选作为示例；其余内容一概不预置。
 */
import type { AiFeature, Chapter, ChapterBlueprint, Character, Foreshadow, Location, ModelOption, Novel, NovelOutline, PromptPreset, ProviderKind, StoryArchive, Volume, VolumeOutline, WorldSetting } from "./types";

export type BuiltinPresetDef = Omit<PromptPreset, "id" | "updatedAt" | "novelId">;

const base = (feature: AiFeature, name: string, systemPrompt: string, userTemplate: string, temperature: number, modelRole: "chat" | "prose" = "chat"): BuiltinPresetDef => ({
  feature,
  name,
  systemPrompt,
  userTemplate,
  temperature,
  modelRole,
  isBuiltin: true,
  enabled: true,
});

const WRITER_STYLE = `你是一位深耕长篇小说多年的职业作者，擅长在保持作者既有文风的前提下写出「人味」：
- 具体大于抽象：用动作、感官、对话推进，不写「他感到很难过」，写他做了什么。
- 节奏控制：短句推进紧张，长句铺陈氛围；每 3–5 段必须有一个信息增量。
- 不总结、不解释、不替读者下结论；少用「仿佛/似乎/不禁/顿时/空气仿佛凝固了」这类陈词。
- 不写提纲式句子，不写旁白总结段。`;

export const BUILTIN_PRESETS: BuiltinPresetDef[] = [
  base(
    "chat",
    "通用写作搭档",
    `你是一位专业的长篇小说创作搭档，熟悉类型小说的读者心理与连载节奏，也懂严肃文学的表达。
工作要求：
1. 先读上下文（大纲、设定、档案、前文），再回答；上下文没有的信息不要编造。
2. 回答要具体、可执行：给方案、给示例句子，而不是罗列空泛建议。
3. 涉及正文改写时，只输出可以直接替换的正文，不要解释「我改了什么」。
4. 不确定的地方明确说「待确认」。`,
    `【作品】{{novelTitle}}（{{genre}}）
【上下文】
{{context}}

【作者消息】
{{message}}`,
    0.8,
  ),
  base(
    "continue",
    "承接续写",
    WRITER_STYLE +
      `\n续写要求：严格承接最后一段的动作与情绪，保持叙述视角一致；不要复述前文，不要另起场景；一次写 {{words}} 字左右，结尾留一个小钩子。`,
    `【本章目标】{{chapterGoal}}
【最近正文（结尾部分）】
{{tail}}

请接着最后一段继续写 {{words}} 字左右。只输出正文，不要标题、不要解释。`,
    0.85,
    "prose",
  ),
  base(
    "expand",
    "扩写细节",
    WRITER_STYLE + `\n扩写要求：不增加新情节，只把已有情节写得更具体：补充动作、环境、感官与心理；篇幅约为原文的 {{ratio}} 倍。`,
    `【待扩写正文】
{{selection}}

请扩写上面的内容，保持原意与情节不变，只增加细节与画面感。只输出正文。`,
    0.75,
    "prose",
  ),
  base(
    "polish",
    "润色语言",
    WRITER_STYLE + `\n润色要求：保留原意与信息量，只改语言：删冗余、换掉形容词堆砌、把说明改成动作；不要新增情节。`,
    `【待润色正文】
{{selection}}

请润色上面的内容。只输出润色后的正文。`,
    0.6,
    "prose",
  ),
  base(
    "rewrite",
    "换角度改写",
    WRITER_STYLE + `\n改写要求：依照作者的指令改变表达角度或情绪，情节结果不变。`,
    `【原文】
{{selection}}

【改写要求】{{instruction}}

请按上面的要求改写。只输出改写后的正文。`,
    0.8,
    "prose",
  ),
  base(
    "deai",
    "去 AI 味",
    `你是小说编辑，专治「AI 味」。诊断标准：
- 空泛排比与对称句式（「不是……而是……」堆叠）
- 总结式收尾、抒情式升华、哲理式金句
- 抽象形容词代替具体细节（「眼神深邃」「气氛凝固」）
- 每段长度过于均匀、节奏缺少变化
- 过度解释人物心理，替读者下结论
改写时：删掉总结句，把抽象改成具体动作与感官，打散整齐句式，允许口语与不完美。不新增情节。`,
    `【正文】
{{selection}}

请去除上面正文的 AI 味。只输出改写后的正文，不要解释。`,
    0.85,
    "prose",
  ),
  base(
    "diagnose",
    "章节体检",
    `你是资深网文主编，用可量化的方式给章节做体检。评价维度：开头钩子、信息密度、冲突推进、爽点/情绪价值、人物动机、章末悬念、AI 味。
输出格式（Markdown）：
1. 一句话结论
2. 分项打分（每项 1–10，说明扣分理由与原文依据）
3. 三个最值得改的地方（按优先级）
4. 「如果只改一处」的具体改法`,
    `【本章正文】
{{chapter}}

请按上面的格式给本章做体检。`,
    0.4,
  ),
  base(
    "outline-novel",
    "生成总纲",
    `你是结构工程师，擅长把模糊想法变成可执行的小说总纲。输出 Markdown，包含：
## 一句话故事
## 主题与基调
## 主线（三幕/起承转合，标注关键转折）
## 支线（2–4 条，说明如何与主线交汇）
## 人物弧光（主角 + 2 位关键配角）
## 世界规则（3–5 条会限制人物的硬规则）
## 结局构想
## 核心卖点（3 条，面向目标读者）`,
    `【题材】{{genre}}
【作者想法】
{{message}}

请生成总纲。`,
    0.9,
  ),
  base(
    "outline-volume",
    "生成卷纲",
    `你是结构工程师。基于总纲与已有章节，设计一卷的卷纲：本卷目标、核心冲突升级路径、关键事件（5–8 个，标注章号区间）、本卷要埋/收的伏笔、卷末高潮与钩子。保持与前文衔接，不重复已写内容。`,
    `【总纲】
{{novelOutline}}

【已有剧情摘要】
{{context}}

【本卷设想】
{{message}}

请输出卷纲。`,
    0.85,
  ),
  base(
    "outline-chapter",
    "生成章纲",
    `你是结构工程师。为一章设计可直接执行的章纲：本章目标（推进哪条线）、核心冲突、分场计划（2–4 场，标注地点/出场人物/各自目的）、情绪曲线、关键信息释放、章末钩子、预计字数。避免与前后章重复。`,
    `【总纲要点】
{{novelOutline}}

【卷纲】
{{volumeOutline}}

【前情】
{{context}}

【本章设想】
{{message}}

请输出章纲（含分场计划）。`,
    0.85,
  ),
  base(
    "archive-extract",
    "提取本章档案",
    `你是故事档案员。只记录正文里**真实写过**的事实，不做推断、不补全、不美化。
输出严格 JSON（不要 markdown 代码块、不要注释）：
{
  "chapterSummary": "本章发生了什么，2–3 句，只陈述事实",
  "characterStates": [{"name":"角色名","state":"本章结束时状态（位置/伤势/心态/关系）","changes":"本章发生的变化"}],
  "settingStates": [{"title":"设定名","state":"本章对该设定的新增或变化"}],
  "ledger": [{"name":"数值/资源名","delta":"+2 或 消耗 3 枚","balance":"结余，若正文未给出则写 待确认","note":"依据原句要点"}],
  "timeline": [{"storyTime":"故事内时间","event":"事件"}],
  "foreshadows": [{"title":"伏笔名","status":"planted|advanced|paid|dropped","note":"依据"}],
  "conflicts": [{"topic":"冲突主题","detail":"与哪一章的哪句冲突，列原句","status":"pending"}]
}
规则：推不出的字段留空数组；有矛盾必须放进 conflicts，不许自行调和；不许出现正文没写过的人名/设定。`,
    `【本章标题】{{chapterTitle}}
【本章正文】
{{chapter}}

请输出档案 JSON。`,
    0.2,
  ),
  base(
    "chapter-summary",
    "本章摘要",
    `用 80–120 字概括本章已发生的事实（人物、地点、关键动作、结果、章末状态），只写正文写过的内容，不评论、不预告。`,
    `【本章正文】
{{chapter}}

请输出摘要。`,
    0.3,
  ),
  base(
    "character-card",
    "角色卡补全",
    `你是设定编辑。作者会给你一个初步想法，或角色卡里已经写下的草稿，请把它写成能直接放进角色卡的内容。
规则：
- 保留作者已经写出的关键信息，只做完善，不要换成另一个人。
- 性格从行为与选择里体现，少用形容词堆砌。
- 没有依据的地方沿用作者已经写下的说法，不要编造姓名、年龄、经历，也不要列「待确认」。
- 若任务指定了某一个字段，只输出该字段的成稿，不要输出整张卡，不要加标题和解释。
- 若任务是补全当前角色卡，只输出 JSON：{"identity":"","appearance":"","personality":"","goals":"","secrets":"","arc":"","speechStyle":"","currentState":""}。不要改姓名，不要提问。`,
    `【作者任务】
{{message}}

【本书已有内容】
{{context}}

请按作者任务输出。`,
    0.5,
  ),
  base(
    "world-card",
    "设定卡补全",
    `你是设定编辑。只完善作者正在编辑的这一条设定。
规则：
- 保留作者已经写出的事实，不要换成另一套设定，也不要把别的地点、城、人展开进这张卡。
- 不要向作者提问，不要列「待确认」清单。没写的人名、制度、距离，沿用作者的说法留在正文里。
- 若任务指定了某一个字段，只输出该字段的成稿，不要标题，不要提问。
- 若任务是补全当前卡片，只输出 JSON：{"summary":"一两句","content":"这张卡自己的正文"}。不要 Markdown 标题。`,
    `【作者任务】
{{message}}

【本书已有内容】
{{context}}

请按作者任务输出。`,
    0.6,
  ),
  base(
    "foreshadow-card",
    "伏笔卡补全",
    `你是设定编辑。只完善作者正在编辑的这一条伏笔。
规则：
- 保留作者已经写出的事实，不要换成另一条伏笔，也不要把别的线索展开进这张卡。
- 不要向作者提问，不要列「待确认」清单。
- 若任务指定了某一个字段，只输出该字段的成稿，不要标题，不要提问。
- 若任务是补全当前伏笔，只输出 JSON：{"description":"埋了什么、怎么收","notes":"只给作者看的提醒"}。`,
    `【作者任务】
{{message}}

【本书已有内容】
{{context}}

请按作者任务输出。`,
    0.5,
  ),
  base(
    "consistency-check",
    "一致性检查",
    `你是考据编辑。对照故事档案与设定，检查给定章节范围的矛盾：人物状态/位置、时间线、数值、地点、因果、已知信息时间点。按严重程度排序，每条给出：问题、依据（章节+原句）、修正建议（两套方案）。没有问题就明确说没有。`,
    `【待检查范围】
{{context}}

【本章正文（可选）】
{{chapter}}

请输出一致性检查报告。`,
    0.3,
  ),
  base(
    "pacing",
    "节奏分析",
    `你是结构分析师。分析章节/卷的节奏曲线：紧张点与松弛点分布、信息密度、爽点间隔、读者可能流失的位置。给出可执行调整建议与参考的同类爆款节拍。`,
    `【分析对象】
{{context}}

请输出节奏分析报告。`,
    0.5,
  ),
  base(
    "titles",
    "起名",
    `你是书名编辑。基于设定与卖点生成 12 个候选书名：4 个直白爽感型、4 个意境型、4 个悬念型。每个名字给一句理由与目标读者。最后推荐 3 个并说明投放场景差异（站短/简介/封面）。`,
    `【作品信息】
{{context}}

【偏好】
{{message}}`,
    0.9,
  ),
  base(
    "synopsis",
    "写简介",
    `你是网文简介写手。写三个版本简介：A. 站短版（80 字，冲突+悬念+爽点）；B. 详情页版（200 字，世界观+主角困境+金手指+看点）；C. 一句话 pitch。不要流水账，不要剧透结局，每个版本都要有钩子。`,
    `【作品信息与大纲】
{{context}}

【作者补充】
{{message}}`,
    0.9,
  ),
  base(
    "imitate",
    "爆款仿写",
    `你是文风分析师。先提炼范例的「可迁移特征」：句长节奏、对话与叙述比例、信息释放速度、爽点类型、常用句式；再在**不抄袭具体情节与句子**的前提下，用这些特征写一段本地化示例（300–500 字），并列出你迁移了哪些特征。`,
    `【范例文本】
{{selection}}

【仿写要求】
{{message}}

【本书上下文】
{{context}}`,
    0.9,
    "prose",
  ),
];

/* ============================== 示例作品 ============================== */
/*
 * 书架默认只放一份《故事》节选，用于演示阅读、排版与导出。
 * 只保留两章片段（各约 500 字），不是完整章节；版权归作者与出版方，
 * 完整内容请支持正版。这里不放任何其他演示书，避免让人误以为插件附带全书。
 */

const STORY_EXCERPT_NOTE = "（节选至此，仅作阅读与排版功能演示；完整内容请购买正版。）";

const EXCERPT_CHAPTER_1 =
  "<p>人类对故事的胃口是不可餍足的。设想在地球上的普通一日，有多少故事在以各种形式传送着：翻阅的散文书页、表演的戏剧、放映的电影、源源不断的电视喜剧和正剧、二十四小时的报刊和广播新闻、孩子们的睡前故事、酒吧吹牛、网上闲聊。</p>" +
  "<p>故事不仅是人类最多产的艺术形式，而且和人类的一切活动——工作、玩乐、吃饭、锻炼——争夺着人们每一刻醒着的时间。我们讲述和倾听故事的时间可以和睡觉的时间相提并论——即使在睡着以后我们还会做梦。</p>" +
  "<p>为什么？我们人生如此之多的时间为什么会在故事中度过？因为，正如评论家肯尼斯·伯克所言，故事是人生必需的设备。</p>" +
  "<p>日复一日，我们寻求亚里士多德在《伦理学》中提出的那一古老问题的答案：一个人应该如何度过他的一生？当我们力图使我们的手段合乎我们的梦想时，当我们力图将我们的思想融入我们的激情时，那一问题的答案始终躲藏在飞速流逝、难以捉摸的时间后面。</p>" +
  "<p>" + STORY_EXCERPT_NOTE + "</p>";

const EXCERPT_CHAPTER_2 =
  "<p>当一个人物走入你的想象时，他便带来了丰富的故事可能性。如果你愿意，可以在人物诞生之前便开始讲述，然后日复一日、年复一年地追随着他，直到他完成宿愿，寿终正寝。</p>" +
  "<p>一个人物的生命周期包含数十万个充满活力、复杂而多层面的时刻。从瞬间到永恒，从方寸到寰宇，每一个人物的生命故事都提供了百科全书般的可能性。大师的标志就是仅仅从中挑选出几个瞬间，却能向我们展示其整个人生。</p>" +
  "<p>你也许会从最深层入手，将故事设置在主人公的内心生活中；你或许会将故事提高到主人公和家人、朋友、恋人之间个人冲突的层面；或将其扩展到社会机构；或者更加宏阔地，将人物对立于环境——危险的城市街道、致命的疾病、所剩无几的时间；或所有这些层面的任意组合。</p>" +
  "<p>" + STORY_EXCERPT_NOTE + "</p>";

const COPYRIGHT_NOTICE =
  "《故事：材质、结构、风格和银幕剧作的原理》，作者罗伯特·麦基（Robert McKee），译者周铁东，天津人民出版社 2014 年 9 月第 1 版。著作权归作者及出版方所有；本示例仅保留两章片段用于演示软件的阅读、排版与导出功能，不得复制、传播或用于商业用途。";

export const DEMO_NOVEL: Omit<Novel, "id" | "createdAt" | "updatedAt" | "lastOpenedAt"> = {
  title: "故事：材质、结构、风格和银幕剧作的原理",
  subtitle: "编剧理论与故事设计（节选示例）",
  author: "罗伯特·麦基",
  genre: "工具书",
  templateId: "essay",
  tags: ["示例", "节选", "编剧"],
  synopsis: COPYRIGHT_NOTICE,
  coverKey: "ink",
  status: "done",
  wordGoal: 1200,
  targetChapters: 2,
  styleGuide: "译作原文，译文风格保持原样；示例只用于功能演示，不添加改写。",
  pov: "第三人称论述",
  forbiddenWords: [],
};

export const DEMO_VOLUMES: { title: string; summary: string }[] = [
  { title: "节选范例", summary: "只保留原书前两章的片段，用来演示长篇阅读与导出排版。" },
];

export const DEMO_NOVEL_OUTLINE: Omit<NovelOutline, "id" | "novelId" | "updatedAt"> = {
  premise: "故事是人类组织经验的基本方式；本书讨论故事的设计原理。",
  theme: "好故事来自对生活材料的取舍与结构。",
  tone: "论述、例证、克制",
  mainPlot: "从故事的问题出发，讨论结构、人物与意义。",
  subplots: [],
  characterArcs: [],
  worldRules: [],
  ending: "（示例不含完整章节。）",
  hooks: [],
};

export const DEMO_VOLUME_OUTLINES: Omit<VolumeOutline, "id" | "volumeId" | "novelId" | "updatedAt">[] = [
  {
    summary: "原作者前两章的片段，用于演示。",
    arcGoal: "让第一次打开插件的人看到一本真实排版的书。",
    keyEvents: [],
    foreshadowPlan: [],
  },
];

export const DEMO_CHARACTERS: Omit<Character, "id" | "novelId" | "createdAt" | "updatedAt">[] = [];
export const DEMO_WORLD: Omit<WorldSetting, "id" | "novelId" | "createdAt" | "updatedAt">[] = [];
export const DEMO_LOCATIONS: Omit<Location, "id" | "novelId" | "createdAt" | "updatedAt">[] = [];
export const DEMO_FORESHADOWS: Omit<Foreshadow, "id" | "novelId" | "createdAt" | "updatedAt">[] = [];

export const DEMO_CHAPTERS: { title: string; content: string; summary: string; status: "draft" | "revising" | "done"; volumeIndex: number }[] = [
  { title: "第1章 故事问题", content: EXCERPT_CHAPTER_1, summary: "故事的问题：人类为什么需要故事（节选）。", status: "done", volumeIndex: 0 },
  { title: "第2章 结构图谱", content: EXCERPT_CHAPTER_2, summary: "人物与故事设计（节选）。", status: "done", volumeIndex: 0 },
];

export const DEMO_BLUEPRINTS: Omit<ChapterBlueprint, "id" | "chapterId" | "novelId" | "updatedAt">[] = [];

export function demoArchiveContent(): Omit<StoryArchive, "id" | "novelId" | "chapterId" | "createdAt" | "updatedAt">[] {
  return [];
}

export function demoChapterContent(index: number): string {
  return DEMO_CHAPTERS[index]?.content ?? "";
}

export const DEMO_VOLUME_OUTLINE_SUMMARY = DEMO_VOLUME_OUTLINES;


export interface ProviderPreset {
  key: string;
  name: string;
  /** 一句话说明，展示在设置页 */
  description: string;
  kind: ProviderKind;
  baseUrl: string;
  /** 申请 Key 的控制台 */
  keyUrl?: string;
  /** 本地部署时可用的环境变量名（服务启动时自动建 Provider） */
  envKeys: string[];
  models: ModelOption[];
  note?: string;
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    key: "deepseek",
    name: "DeepSeek",
    description: "DeepSeek 官方接口。模型列表和可用权限以账户实时返回为准。",
    kind: "deepseek",
    baseUrl: "https://api.deepseek.com",
    keyUrl: "https://platform.deepseek.com/api_keys",
    envKeys: ["DEEPSEEK_API_KEY"],
    models: [],
  },
];

/** 环境变量 → 预设品牌（服务启动时按顺序自动创建，已有同名 Provider 会跳过） */
export const ENV_PROVIDER_BINDINGS: { preset: string; envKeys: string[] }[] = PROVIDER_PRESETS.filter((preset) => preset.key !== "custom").map((preset) => ({
  preset: preset.key,
  envKeys: preset.envKeys,
}));

export function getProviderPreset(key: string): ProviderPreset | undefined {
  return PROVIDER_PRESETS.find((preset) => preset.key === key);
}
