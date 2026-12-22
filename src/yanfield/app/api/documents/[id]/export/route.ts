import { bad, handle, notFound } from "@/lib/api-utils";
import { getDocument } from "@/lib/db/documents";
import { buildDocumentExport, buildExportResponse, dateStamp, safeFileName } from "@/app/api/_lib/export";
import { buildDocumentDocx, DOCUMENT_DOCX_CONTENT_TYPE } from "@/app/api/_lib/document-docx";
import { queryParam } from "@/app/api/_lib/http";
import type { DocumentExportFormat } from "@/app/api/_lib/export";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 下载独立文档：Markdown、纯文本或可交给 Word / WPS 继续排版的 DOCX。 */
export const GET = handle<{ id: string }>(async (request, { params }) => {
  const document = getDocument(params.id);
  if (!document) return notFound("文档不存在");
  const raw = queryParam(request, "format");
  if (raw === "docx") {
    const title = document.title.replace(/\s+/g, " ").trim() || "未命名文档";
    const fileName = `${safeFileName(title)}-${dateStamp()}.docx`;
    return new Response(new Uint8Array(buildDocumentDocx(document)), {
      headers: {
        "Content-Type": DOCUMENT_DOCX_CONTENT_TYPE,
        "Content-Disposition": `attachment; filename="clio-${dateStamp()}.docx"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
        "Cache-Control": "no-store",
      },
    });
  }
  if (raw && raw !== "md" && raw !== "txt") return bad("导出格式仅支持 Markdown、纯文本或 Word 文档");
  const format: DocumentExportFormat = raw === "txt" ? "txt" : "md";
  return buildExportResponse(buildDocumentExport(document, format));
});
