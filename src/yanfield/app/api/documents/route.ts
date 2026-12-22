import { bad, handle, ok } from "@/lib/api-utils";
import { readOptionalBody } from "@/app/api/_lib/http";
import { createDocument, listDocuments } from "@/lib/db/documents";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle(async () => ok({ items: listDocuments() }));

export const POST = handle(async (request) => {
  const body = await readOptionalBody(request);
  const title = typeof body.title === "string" ? body.title.trim() : undefined;
  const content = typeof body.content === "string" ? body.content : undefined;
  if (content?.includes("data-document-id")) return bad("文档正文不能包含其他文档的联动块");
  return ok(createDocument({ title, content }));
});
