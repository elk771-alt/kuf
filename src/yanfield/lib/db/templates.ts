import { all, get, nowIso, parseJson, run, toJson } from "@/lib/db";
import { uid } from "@/lib/ui/cn";
import type { TemplateExportKind, TemplateSection, WritingTemplate } from "@/lib/templates";

interface TemplateRow {
  id: string;
  name: string;
  kind: string;
  description: string;
  schema: string;
  builtin: number;
  created_at: string;
  updated_at: string;
}

interface TemplateSchema {
  unitLabel?: string;
  groupLabel?: string;
  aiGuide?: string;
  sections?: TemplateSection[];
  exportKind?: TemplateExportKind;
}

export interface CustomTemplateInput {
  name: string;
  description?: string;
  unitLabel?: string;
  groupLabel?: string;
  aiGuide?: string;
  exportKind?: TemplateExportKind;
  sections: TemplateSection[];
}

const EXPORT_KINDS: TemplateExportKind[] = ["prose", "screenplay", "paper", "shots", "document"];

function cleanSections(input: unknown): TemplateSection[] {
  if (!Array.isArray(input)) return [];
  return input
    .map((item) => {
      const value = item as Partial<TemplateSection>;
      return {
        title: String(value?.title ?? "").trim().slice(0, 40),
        hint: String(value?.hint ?? "").trim().slice(0, 200),
        placeholder: value?.placeholder ? String(value.placeholder).slice(0, 200) : "",
      };
    })
    .filter((section) => section.title);
}

function toTemplate(row: TemplateRow): WritingTemplate {
  const schema = parseJson<TemplateSchema>(row.schema, {});
  return {
    id: row.id,
    label: row.name,
    description: row.description || "自定义模板",
    unitLabel: schema.unitLabel?.trim() || "章",
    groupLabel: schema.groupLabel?.trim() || "卷",
    aiGuide: schema.aiGuide?.trim() || "按这个模板的体例写；遵守小节顺序，不写与本节无关的内容。",
    exportKind: EXPORT_KINDS.includes(schema.exportKind as TemplateExportKind) ? (schema.exportKind as TemplateExportKind) : "prose",
    sections: cleanSections(schema.sections),
  };
}

export function listCustomTemplates(): WritingTemplate[] {
  return all<TemplateRow>("SELECT * FROM templates WHERE builtin = 0 ORDER BY updated_at DESC").map(toTemplate);
}

export function getCustomTemplate(id: string): WritingTemplate | null {
  const row = get<TemplateRow>("SELECT * FROM templates WHERE id = ? AND builtin = 0", [id]);
  return row ? toTemplate(row) : null;
}

export function createCustomTemplate(input: CustomTemplateInput): WritingTemplate {
  const name = input.name.trim().slice(0, 30);
  if (!name) throw new Error("模板名不能为空");
  const sections = cleanSections(input.sections);
  if (sections.length === 0) throw new Error("至少加一个小节");
  const now = nowIso();
  const id = uid("tpl");
  const schema: TemplateSchema = {
    unitLabel: input.unitLabel?.trim() || "章",
    groupLabel: input.groupLabel?.trim() || "卷",
    aiGuide: input.aiGuide?.trim() || "",
    exportKind: input.exportKind ?? "prose",
    sections,
  };
  run(
    "INSERT INTO templates (id, name, kind, description, schema, builtin, created_at, updated_at) VALUES (?,?,?,?,?,0,?,?)",
    [id, name, input.kind ?? "custom", (input.description ?? "").trim().slice(0, 200), toJson(schema), now, now],
  );
  return getCustomTemplate(id)!;
}

export function updateCustomTemplate(id: string, patch: Partial<CustomTemplateInput>): WritingTemplate | null {
  const existing = get<TemplateRow>("SELECT * FROM templates WHERE id = ? AND builtin = 0", [id]);
  if (!existing) return null;
  const schema = parseJson<TemplateSchema>(existing.schema, {});
  const next: TemplateSchema = {
    unitLabel: patch.unitLabel?.trim() || schema.unitLabel || "章",
    groupLabel: patch.groupLabel?.trim() || schema.groupLabel || "卷",
    aiGuide: patch.aiGuide !== undefined ? patch.aiGuide.trim().slice(0, 2000) : schema.aiGuide ?? "",
    exportKind: patch.exportKind ?? schema.exportKind ?? "prose",
    sections: patch.sections ? cleanSections(patch.sections) : cleanSections(schema.sections),
  };
  if (next.sections.length === 0) throw new Error("至少加一个小节");
  run("UPDATE templates SET name = ?, description = ?, schema = ?, updated_at = ? WHERE id = ?", [
    patch.name !== undefined ? patch.name.trim().slice(0, 30) || existing.name : existing.name,
    patch.description !== undefined ? patch.description.trim().slice(0, 200) : existing.description,
    toJson(next),
    nowIso(),
    id,
  ]);
  return getCustomTemplate(id);
}

export function deleteCustomTemplate(id: string): boolean {
  const result = run("DELETE FROM templates WHERE id = ? AND builtin = 0", [id]);
  return Number(result.changes ?? 0) > 0;
}
