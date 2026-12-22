"use client";

import * as React from "react";
import { Link2 } from "lucide-react";
import { Button, Dialog, Select, useToast } from "@/components/ui/kit";
import { apiGet, apiPost, notifyDataChanged } from "@/lib/client/api";
import { useT } from "@/lib/i18n";
import type { Chapter, DocumentFile, Novel, Volume } from "@/lib/types";

type InsertPosition = "start" | "end" | "after";

interface TreeResponse {
  novel: Novel;
  volumes: Array<Volume & { chapters: Chapter[] }>;
  looseChapters: Chapter[];
}

interface BlockItem {
  id: string;
  ordinal: number;
  preview: string;
}

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

export function InsertDocumentDialog({
  open,
  onClose,
  documentId,
  documentTitle,
  onInserted,
}: {
  open: boolean;
  onClose: () => void;
  documentId: string;
  documentTitle: string;
  onInserted?: (document: DocumentFile, chapter: Chapter) => void;
}) {
  const tr = useT();
  const { toast } = useToast();
  const [novels, setNovels] = React.useState<Novel[]>([]);
  const [novelId, setNovelId] = React.useState("");
  const [chapters, setChapters] = React.useState<Array<{ id: string; label: string; updatedAt: string }>>([]);
  const [chapterId, setChapterId] = React.useState("");
  const [position, setPosition] = React.useState<InsertPosition>("end");
  const [blocks, setBlocks] = React.useState<BlockItem[]>([]);
  const [afterBlockId, setAfterBlockId] = React.useState("");
  const [loading, setLoading] = React.useState(false);
  const [blocksLoading, setBlocksLoading] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setNovels([]);
    setNovelId("");
    setChapters([]);
    setChapterId("");
    setBlocks([]);
    setBlocksLoading(false);
    setAfterBlockId("");
    setPosition("end");
    apiGet<{ items: Novel[] }>("/api/novels")
      .then((result) => {
        if (cancelled) return;
        setNovels(result.items);
        setNovelId(result.items[0]?.id ?? "");
      })
      .catch((cause) => {
        if (!cancelled) setError(errorMessage(cause));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  React.useEffect(() => {
    if (!open || !novelId) {
      setChapters([]);
      setChapterId("");
      return;
    }
    let cancelled = false;
    setChapters([]);
    setChapterId("");
    setError(null);
    apiGet<TreeResponse>(`/api/novels/${novelId}/tree?view=summary`)
      .then((tree) => {
        if (cancelled) return;
        const list = [
          ...tree.volumes.flatMap((volume) =>
            volume.chapters.map((chapter) => ({ id: chapter.id, label: `${volume.title} · ${chapter.title}`, updatedAt: chapter.updatedAt })),
          ),
          ...tree.looseChapters.map((chapter) => ({ id: chapter.id, label: chapter.title, updatedAt: chapter.updatedAt })),
        ];
        setChapters(list);
        setChapterId(list[0]?.id ?? "");
      })
      .catch((cause) => {
        if (!cancelled) setError(errorMessage(cause));
      });
    return () => {
      cancelled = true;
    };
  }, [open, novelId]);

  React.useEffect(() => {
    if (!open || !chapterId || position !== "after") {
      setBlocksLoading(false);
      return;
    }
    let cancelled = false;
    setBlocks([]);
    setBlocksLoading(true);
    setAfterBlockId("");
    apiGet<{ blocks: BlockItem[] }>(`/api/chapters/${chapterId}/blocks`)
      .then((result) => {
        if (cancelled) return;
        setBlocks(result.blocks);
        setAfterBlockId(result.blocks[0]?.id ?? "");
      })
      .catch((cause) => {
        if (!cancelled) setError(errorMessage(cause));
      })
      .finally(() => {
        if (!cancelled) setBlocksLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, chapterId, position]);

  const submit = async () => {
    const chapter = chapters.find((item) => item.id === chapterId);
    if (!chapter || busy) return;
    if (position === "after" && !afterBlockId) {
      setError(tr("这一章还没有可插入的位置，请改选章首或章末。"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await apiPost<{ chapter: Chapter; document: DocumentFile }>(`/api/chapters/${chapterId}/documents`, {
        documentId,
        position,
        afterBlockId: position === "after" ? afterBlockId : undefined,
        expectedUpdatedAt: chapter.updatedAt,
      });
      notifyDataChanged("documents");
      notifyDataChanged("chapters");
      toast({
        title: tr("已插入章节"),
        description: tr("《{title}》已和这本书保持同步。", { title: documentTitle }),
        tone: "success",
      });
      onInserted?.(result.document, result.chapter);
      onClose();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const noNovels = !loading && novels.length === 0;
  const noChapters = !loading && novels.length > 0 && !chapters.length;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={tr("插入到作品")}
      description={tr("把这篇文档插入某一章。插入的是联动块：之后两边修改会互相同步。")}
      width={560}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>{tr("取消")}</Button>
          <Button variant="primary" loading={busy} disabled={!chapterId || loading || (position === "after" && !afterBlockId)} onClick={() => void submit()}>
            {tr("插入章节")}
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        {loading ? <p className="text-[12px] text-ink-3">{tr("正在加载作品…")}</p> : null}
        {noNovels ? (
          <p className="rounded-md border border-line bg-surface-2/40 px-3 py-3 text-[12px] leading-relaxed text-ink-3">
            {tr("书架里还没有作品。请先在书架新建一本作品并添加章节，再把文档插入。")}
          </p>
        ) : null}
        {!loading && !noNovels ? (
          <>
            <Select
              label={tr("作品")}
              value={novelId}
              onChange={(event) => setNovelId(event.target.value)}
              options={novels.map((novel) => ({ value: novel.id, label: novel.title }))}
            />
            <Select
              label={tr("章节")}
              value={chapterId}
              onChange={(event) => setChapterId(event.target.value)}
              options={chapters.map((chapter) => ({ value: chapter.id, label: chapter.label }))}
              disabled={!chapters.length}
            />
            {noChapters ? <p className="text-[12px] text-ink-3">{tr("这本书还没有章节，请先在作品里添加章节。")}</p> : null}
            <Select
              label={tr("插入位置")}
              value={position}
              onChange={(event) => setPosition(event.target.value as InsertPosition)}
              options={[
                { value: "end", label: tr("章末") },
                { value: "start", label: tr("章首") },
                { value: "after", label: tr("指定段落之后") },
              ]}
              disabled={!chapterId}
            />
            {position === "after" ? (
              blocksLoading ? (
                <p className="text-[12px] text-ink-3">{tr("正在加载段落…")}</p>
              ) : blocks.length > 0 ? (
                <Select
                  label={tr("插在哪一段之后")}
                  value={afterBlockId}
                  onChange={(event) => setAfterBlockId(event.target.value)}
                  options={blocks.map((block) => ({
                    value: block.id,
                    label: `${block.ordinal + 1}. ${block.preview.slice(0, 34) || tr("（空段落）")}`,
                  }))}
                />
              ) : (
                <p className="text-[12px] text-ink-3">{tr("这一章还没有段落，可改选章首或章末。")}</p>
              )
            ) : null}
            <p className="flex items-start gap-1.5 rounded-md bg-accent/5 px-3 py-2 text-[11.5px] leading-relaxed text-ink-3">
              <Link2 className="mt-0.5 size-3.5 shrink-0 text-accent" aria-hidden />
              {tr("插入后，在这章里改文档的正文，会写回文档并同步其他已嵌入它的章节。删除章节里的联动块不会删除文档本身。")}
            </p>
          </>
        ) : null}
        {error ? <p className="text-[12px] leading-relaxed text-danger">{error}</p> : null}
      </div>
    </Dialog>
  );
}
