import { readBody } from "@/app/api/_lib/http";
import { bad, notFound, ok } from "@/lib/api-utils";
import { deleteCustomTemplate, updateCustomTemplate } from "@/lib/db/templates";
import { invalidateTemplateCache } from "@/lib/template-registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = await readBody(request);
  try {
    const item = updateCustomTemplate(id, {
      name: typeof body.name === "string" ? body.name : undefined,
      description: typeof body.description === "string" ? body.description : undefined,
      unitLabel: typeof body.unitLabel === "string" ? body.unitLabel : undefined,
      groupLabel: typeof body.groupLabel === "string" ? body.groupLabel : undefined,
      aiGuide: typeof body.aiGuide === "string" ? body.aiGuide : undefined,
      exportKind: typeof body.exportKind === "string" ? (body.exportKind as never) : undefined,
      sections: Array.isArray(body.sections) ? body.sections : undefined,
    });
    if (!item) return notFound("模板不存在");
    invalidateTemplateCache();
    return ok({ item });
  } catch (error) {
    return bad(error instanceof Error ? error.message : "保存模板失败");
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const deleted = deleteCustomTemplate(id);
  if (!deleted) return notFound("模板不存在或不能删除");
  invalidateTemplateCache();
  return ok({ deleted: true });
}
