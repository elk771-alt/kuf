/**
 * 伴写的风格与长度选项：前后端共用的纯数据，不依赖 React 或 node 模块。
 * 风格只影响「怎么写」，不改变故事内容；正文的人称、语气仍以上文为准。
 */

export type CompanionStyle = "profile" | "plain" | "literary" | "colloquial" | "terse" | "custom";

export interface CompanionStyleOption {
  value: CompanionStyle;
  /** 中文即词条 key，渲染时 tr() */
  label: string;
  hint: string;
}

export const COMPANION_STYLE_OPTIONS: CompanionStyleOption[] = [
  { value: "profile", label: "跟随文风档案", hint: "用当前启用的文风档案守则；没有档案时按上文自然写。" },
  { value: "plain", label: "平实克制", hint: "干净、少形容词，像日常叙述。" },
  { value: "literary", label: "文学画面", hint: "重视画面与节奏，允许短句和留白。" },
  { value: "colloquial", label: "口语对白", hint: "贴近人物说话方式，句子更短。" },
  { value: "terse", label: "冷峻简洁", hint: "不解释情绪，动作和事实说话。" },
  { value: "custom", label: "自定义", hint: "用下面这段要求约束续写。" },
];

export function isCompanionStyle(value: unknown): value is CompanionStyle {
  return COMPANION_STYLE_OPTIONS.some((option) => option.value === value);
}

/** 把风格转成给模型的指令；跟随档案或空自定义时不额外加话。 */
export function companionStyleText(style: CompanionStyle, custom: string, locale: "zh" | "en"): string {
  const customText = (custom ?? "").trim().slice(0, 300);
  const zh: Partial<Record<CompanionStyle, string>> = {
    plain: "文风：平实克制，少用形容词和比喻，像日常叙述。",
    literary: "文风：书面而有画面感，重视节奏与留白，句子长短交错。",
    colloquial: "文风：口语化，贴近人物说话的口气，句子偏短。",
    terse: "文风：冷峻简洁，不解释人物情绪，用动作和事实推进。",
  };
  const en: Partial<Record<CompanionStyle, string>> = {
    plain: "Style: plain and restrained, few adjectives or metaphors, like everyday narration.",
    literary: "Style: literary and visual, attentive to rhythm and silence, varied sentence length.",
    colloquial: "Style: colloquial, close to how the character actually speaks, shorter sentences.",
    terse: "Style: terse and cold, never explain feelings, let action and fact carry the scene.",
  };
  if (style === "custom") {
    if (!customText) return "";
    return locale === "en" ? `Style rules from the author: ${customText}` : `作者给的文风要求：${customText}`;
  }
  return (locale === "en" ? en[style] : zh[style]) ?? "";
}

/** 自定义风格的示范提示词：让用户知道「可以约束到什么程度」。 */
export interface CompanionExample {
  /** 中文标题即词条 key */
  title: string;
  zh: string;
  en: string;
}

export const COMPANION_EXAMPLES: CompanionExample[] = [
  {
    title: "冷硬派对白",
    zh: "文风：冷硬、克制。句子短，少用形容词和比喻。对白占七成，人物不解释自己的动机。环境只写能推进气氛的细节。不写心理独白，不总结，结尾停在一个动作上。",
    en: "Style: hard-boiled and restrained. Short sentences, few adjectives or metaphors. About seventy percent dialogue; characters never explain their motives. Describe only details that raise the tension. No interior monologue, no summary; end on a physical action.",
  },
  {
    title: "古典白话",
    zh: "文风：明清白话，半文半白。多用四字短语和短句，不用现代词与网络语。叙述者冷静旁观，不替人物抒情。对白带称谓，语气分尊卑。",
    en: "Style: late-imperial vernacular, half classical and half colloquial. Favor four-character phrases and short clauses; avoid modern or internet vocabulary. The narrator observes coolly and never emotes for the characters. Dialogue uses forms of address and marks rank.",
  },
  {
    title: "电影镜头感",
    zh: "文风：电影镜头感。每段先给环境和动作，再给台词。不写「他想」，用动作、光影和物件表达情绪。一段只做一件事。结尾停在一个画面上，不解释。",
    en: "Style: cinematic. Each paragraph starts with setting and action, then dialogue. Never write \"he thought\"; show feeling through action, light and objects. One beat per paragraph. End on an image, without explanation.",
  },
];
