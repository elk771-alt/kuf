import { bad, handle, ok } from "@/lib/api-utils";
import { createStyleProfile, listStyleProfiles } from "@/lib/db/style-profiles";
import { MAX_STYLE_SAMPLE_CHARS } from "@/lib/style-profile";
import { pickFields, readBody, requireString, type FieldSpec } from "@/app/api/_lib/http";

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

export const GET = handle(async () => ok({ items: listStyleProfiles() }));

export const POST = handle(async (request) => {
  const body = await readBody(request);
  const name = requireString(body, "name", "档案名").trim();
  if (!name) return bad("档案名不能为空");
  const fields = pickFields(body, STYLE_FIELDS);
  const sampleText = (fields.sampleText ?? "").trim();
  if (sampleText.length > MAX_STYLE_SAMPLE_CHARS) {
    return bad("样本过长，请截取有代表性的一部分（不超过 2 万字）");
  }
  const profile = createStyleProfile({
    name,
    sourceKind: fields.sourceKind === "file" ? "file" : "text",
    sourceName: (fields.sourceName ?? "").trim(),
    sampleText,
    traits: Array.isArray(fields.traits) ? fields.traits.map((item) => String(item).trim()).filter(Boolean) : [],
    rules: (fields.rules ?? "").trim(),
    summary: (fields.summary ?? "").trim(),
    active: fields.active,
  });
  return ok(profile, { status: 201 });
});
