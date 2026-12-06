import { readBody } from "@/app/api/_lib/http";
import { bad, ok } from "@/lib/api-utils";
import { createCustomTemplate, listCustomTemplates } from "@/lib/db/templates";
import { invalidateTemplateCache } from "@/lib/template-registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 自定义模板列表（内置模板在前端常量里，不走库）。 */
export async function GET() {
  return ok({ items: listCustomTemplates() });
}

export async function POST(request: Request) {
  const body = await readBody(request);
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name) return bad("模板名不能为空");
  try {
    const item = createCustomTemplate({
      name,
      description: typeof body.description === "string" ? body.description : "",
      unitLabel: typeof body.unitLabel === "string" ? body.unitLabel : "章",
      groupLabel: typeof body.groupLabel === "string" ? body.groupLabel : "卷",
      aiGuide: typeof body.aiGuide === "string" ? body.aiGuide : "",
      exportKind: typeof body.exportKind === "string" ? (body.exportKind as never) : "prose",
      sections: Array.isArray(body.sections) ? body.sections : [],
    });
    invalidateTemplateCache();
    return ok({ item }, { status: 201 });
  } catch (error) {
    return bad(error instanceof Error ? error.message : "创建模板失败");
  }
}
