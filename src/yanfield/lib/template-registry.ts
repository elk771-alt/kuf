import { getCustomTemplate, listCustomTemplates } from "@/lib/db/templates";
import { DEFAULT_TEMPLATE_ID, TEMPLATES, getTemplate, type WritingTemplate } from "@/lib/templates";

/** 自定义模板按需读库；用短缓存避免每次 AI 调用都查一次。 */
let cache: Map<string, WritingTemplate> | null = null;

export function refreshTemplateCache(): void {
  try {
    cache = new Map(listCustomTemplates().map((template) => [template.id, template]));
  } catch {
    cache = null;
  }
}

export function invalidateTemplateCache(): void {
  cache = null;
}

function customTemplate(id: string): WritingTemplate | null {
  if (!cache) refreshTemplateCache();
  return cache?.get(id) ?? getCustomTemplate(id);
}

/** 内置优先；其次是自定义模板；都找不到回落到小说。 */
export function resolveTemplate(id?: string | null): WritingTemplate {
  if (!id) return getTemplate(DEFAULT_TEMPLATE_ID);
  return TEMPLATES.find((template) => template.id === id) ?? customTemplate(id) ?? getTemplate(DEFAULT_TEMPLATE_ID);
}

export function allTemplates(): WritingTemplate[] {
  return [...TEMPLATES, ...listCustomTemplates()];
}
