import { bad, handle, notFound, ok } from "@/lib/api-utils";
import { deleteStyleProfile, getStyleProfile, updateStyleProfile } from "@/lib/db/style-profiles";
import { MAX_STYLE_SAMPLE_CHARS, type StyleProfile } from "@/lib/style-profile";
import { pickFields, readBody, type FieldSpec } from "@/app/api/_lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STYLE_FIELDS: FieldSpec = {
  name: "str",
  sourceKind: "str",
  sourceName: "str",
  sampleText: "str",
  traits: "str[]",
  rules: "str",
  summary: "str",
  active: "bool",
};

export const GET = handle<{ id: string }>(async (_request, { params }) => {
  const profile = getStyleProfile(params.id);
  if (!profile) return notFound("文风档案不存在");
  return ok(profile);
});

export const PATCH = handle<{ id: string }>(async (request, { params }) => {
  const current = getStyleProfile(params.id);
  if (!current) return notFound("文风档案不存在");
  const body = await readBody(request);
  if (body.expectedUpdatedAt !== undefined && body.expectedUpdatedAt !== current.updatedAt) {
    return bad("档案已有新修改，请重新打开并核对后保存", 409);
  }
  const fields = pickFields<StyleProfile>(body, STYLE_FIELDS);
  if (typeof fields.name === "string") {
    fields.name = fields.name.trim();
    if (!fields.name) return bad("档案名不能为空");
  }
  if (typeof fields.sampleText === "string" && fields.sampleText.length > MAX_STYLE_SAMPLE_CHARS) {
    return bad("样本过长，请截取有代表性的一部分（不超过 2 万字）");
  }
  if (Array.isArray(fields.traits)) {
    fields.traits = fields.traits.map((item) => String(item).trim()).filter(Boolean);
  }
  if (Object.keys(fields).length === 0) return bad("没有可更新的字段");
  return ok(updateStyleProfile(params.id, fields));
});

export const DELETE = handle<{ id: string }>(async (_request, { params }) => {
  if (!getStyleProfile(params.id)) return notFound("文风档案不存在");
  deleteStyleProfile(params.id);
  return ok({ ok: true });
});
