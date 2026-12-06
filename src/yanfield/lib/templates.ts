/**
 * 文体模板：不只是名字，而是决定这本书「以什么为单元、单元里写哪几块、怎么导出」。
 * - 单元（unit）= 目录里的一章；剧本里是「场」，宣传片里是「镜头」，论文里是「节」。
 * - 分组（group）= 单元上一层；剧本里是「幕」，短剧里是「季」。
 * - scaffold 是新建单元时预置的结构，作者可以直接在骨架上写。
 */

export interface TemplateSection {
  /** 小节名，例如「场景标题」「摘要」「镜头 1」 */
  title: string;
  /** 这一节该写什么（也是新建单元时的占位提示） */
  hint: string;
  /** 初始占位正文（可空） */
  placeholder?: string;
}

export type TemplateExportKind = "prose" | "screenplay" | "paper" | "shots" | "document";

export interface WritingTemplate {
  id: string;
  /** 中文名（同时是 i18n 词条 key） */
  label: string;
  /** 一句话说明（中文词条 key） */
  description: string;
  /** 单元名：章 / 场 / 集 / 镜头 / 节 / 篇 */
  unitLabel: string;
  /** 分组名：卷 / 幕 / 季 / 部分 */
  groupLabel: string;
  /** 体例要点，喂给 AI 的上下文 */
  aiGuide: string;
  exportKind: TemplateExportKind;
  /** 单篇：没有章节概念，创建后直接进一篇空白正文；分章：卷/章结构。 */
  layout?: "single" | "chapters";
  sections: TemplateSection[];
}

export const TEMPLATES: WritingTemplate[] = [
  {
    id: "novel",
    label: "小说",
    description: "以章为单元，场景与对白推进故事。",
    unitLabel: "章",
    groupLabel: "卷",
    exportKind: "prose",
    aiGuide: "按长篇小说体例写：以场景和动作推进，少解释多呈现；章内保持视角一致；对白服务于冲突；结尾留钩子。",
    sections: [{ title: "本章目标", hint: "这一章要完成的情节推进" }],
  },
  {
    id: "screenplay",
    label: "影视剧本",
    description: "以场为单位：场景标题、动作、对白。",
    unitLabel: "场",
    groupLabel: "幕",
    exportKind: "screenplay",
    aiGuide:
      "按影视剧本体例写：每个单元是一场戏。第一行写场景标题（内景/外景 · 地点 · 日/夜），然后写动作（现在时、只写镜头里看得见听得见的），再写对白（角色名 + 台词）。不写心理活动，不写镜头术语之外的导演提示。",
    sections: [
      { title: "场景标题", hint: "内景/外景 · 地点 · 日/夜", placeholder: "内景 · 老宅堂屋 · 夜" },
      { title: "动作", hint: "只写可拍到、可听到的动作与画面", placeholder: "老周推门进来，伞尖滴着水。" },
      { title: "对白", hint: "每行「角色：台词」", placeholder: "老周：信是谁送来的？" },
    ],
  },
  {
    id: "short-drama",
    label: "短剧",
    description: "以集为单位，强钩子、快节奏、结尾反转。",
    unitLabel: "集",
    groupLabel: "季",
    exportKind: "screenplay",
    aiGuide:
      "按竖屏短剧体例写：每集 1–2 分钟，开场 3 秒内给冲突或悬念；台词短、动作明确；每集结尾留反转或钩子；少环境描写。",
    sections: [
      { title: "本集钩子", hint: "开场三秒的冲突", placeholder: "她把离婚协议拍在桌上。" },
      { title: "冲突升级", hint: "两次以上推进", placeholder: "婆婆进门，看见协议。" },
      { title: "结尾反转", hint: "下一集的引子", placeholder: "他签了字，却笑了。" },
    ],
  },
  {
    id: "promo",
    label: "宣传片",
    description: "以镜头为单位：镜头号、时长、画面、旁白、字幕。",
    unitLabel: "镜头",
    groupLabel: "段落",
    exportKind: "shots",
    aiGuide:
      "按宣传片脚本体例写：每个单元是一个镜头。写清镜头号、时长（秒）、画面内容（含景别与运镜）、旁白/字幕；旁白用短句，结尾落到主题句与行动号召。",
    sections: [
      { title: "镜头", hint: "景别与画面内容", placeholder: "特写：水面上的信纸" },
      { title: "时长", hint: "秒", placeholder: "4 秒" },
      { title: "画面", hint: "镜头里发生什么", placeholder: "信纸被水浸透，字迹化开。" },
      { title: "旁白/字幕", hint: "与画面配合的短句", placeholder: "有些信，寄不到。" },
    ],
  },
  {
    id: "paper",
    label: "学术论文",
    description: "以节为单位：摘要、引言、方法、结果、讨论、参考文献。",
    unitLabel: "节",
    groupLabel: "章",
    exportKind: "paper",
    aiGuide:
      "按学术论文体例写：每节承担一个论证功能（摘要、引言、方法、结果、讨论、参考文献）。论述克制，区分事实与推断，给出处，不虚构数据与文献；不使用文学修辞。",
    sections: [
      { title: "摘要", hint: "目的、方法、结果、结论", placeholder: "本文考察……" },
      { title: "关键词", hint: "3–6 个" },
      { title: "引言", hint: "问题、现状、缺口" },
      { title: "方法", hint: "材料与分析步骤" },
      { title: "结果与讨论", hint: "发现、限制、意义" },
      { title: "参考文献", hint: "只列真实读过的文献" },
    ],
  },
  {
    id: "gongwen",
    layout: "single",
    label: "公文",
    description: "以节为单位：标题、主送、正文、落款。",
    unitLabel: "节",
    groupLabel: "章",
    exportKind: "document",
    aiGuide:
      "按公文体例写：标题（发文机关 + 事由 + 文种）、主送机关、正文（缘由—事项—要求三段式）、落款与日期。语言庄重简洁，不用口语与文学修辞，不编造政策文号。",
    sections: [
      { title: "标题", hint: "机关 + 事由 + 文种" },
      { title: "主送机关", hint: "受文单位" },
      { title: "正文", hint: "缘由、事项、要求" },
      { title: "落款", hint: "发文机关与日期" },
    ],
  },
  {
    id: "wechat",
    layout: "single",
    label: "公众号",
    description: "以节为单位：标题、导语、小标题、结尾互动。",
    unitLabel: "节",
    groupLabel: "篇",
    exportKind: "document",
    aiGuide:
      "按公众号长文写：开头三行给冲突或承诺；每 300–500 字一个小标题；段落短、句子短；结尾给一句可转发的总结或提问。",
    sections: [
      { title: "标题", hint: "具体、有信息量" },
      { title: "导语", hint: "为什么值得读" },
      { title: "正文", hint: "每节一个观点 + 例子" },
      { title: "结尾", hint: "总结与互动" },
    ],
  },
  {
    id: "essay",
    layout: "single",
    label: "散文",
    description: "以篇为单位：场景、细节、情绪推进。",
    unitLabel: "篇",
    groupLabel: "辑",
    exportKind: "prose",
    aiGuide: "按散文体例写：从具体场景或物件进入，用细节和感官推进，情绪藏在叙述里；不总结道理，结尾停在画面上。",
    sections: [{ title: "入口", hint: "一个场景或物件" }],
  },
];

export const DEFAULT_TEMPLATE_ID = "novel";

export function getTemplate(id: string | null | undefined): WritingTemplate {
  return TEMPLATES.find((template) => template.id === id) ?? TEMPLATES[0];
}

export function isTemplateId(id: string | null | undefined): boolean {
  return TEMPLATES.some((template) => template.id === id);
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** 新建单元时预置的结构 HTML；小说保持空白，其它文体给骨架。 */
export function unitScaffoldHtml(template: WritingTemplate): string {
  if (template.id === "novel") return "";
  return template.sections
    .map((section) => {
      const placeholder = section.placeholder ? `<p>${escapeHtml(section.placeholder)}</p>` : `<p>${escapeHtml(section.hint)}</p>`;
      return `<h2>${escapeHtml(section.title)}</h2>${placeholder}`;
    })
    .join("");
}

/** 该模板是否按「单篇」开始：建书时直接给一篇空白正文，不先建第一章。 */
export function isSingleLayout(templateId: string | null | undefined): boolean {
  if (!templateId) return false;
  return TEMPLATES.find((template) => template.id === templateId)?.layout === "single";
}
