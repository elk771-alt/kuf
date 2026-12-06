import { bad, handle, notFound, ok } from "@/lib/api-utils";
import { tx } from "@/lib/db";
import { createFragment } from "@/lib/db/fragments";
import { splitFragmentText } from "@/lib/fragments";
import { readBody } from "@/app/api/_lib/http";
import * as repo from "@/lib/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 粘贴/导入整段文字，按空行切成碎片后一次性入库。 */
export const POST = handle<{ id: string }>(async (request, { params }) => {
  if (!repo.getNovel(params.id)) return notFound("作品不存在");
  const body = await readBody(request);
  const text = typeof body.text === "string" ? body.text : "";
  if (text.trim().length < 4) return bad("没有可导入的文字");
  const drafts = splitFragmentText(text);
  if (drafts.length === 0) return bad("没有可导入的文字");
  const source = typeof body.source === "string" ? body.source.slice(0, 40) : "import";
  const created = tx(() => drafts.map((draft) => createFragment(params.id, { ...draft, source })));
  return ok({ created: created.length, items: created });
});
