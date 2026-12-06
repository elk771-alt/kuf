"use client";

import * as React from "react";
import { BookMarked, FileUp, Globe } from "lucide-react";
import { Button, Dialog, Input, Select, Textarea, useToast } from "@/components/ui/kit";
import { apiGet, apiPost } from "@/lib/client/api";
import { useT } from "@/lib/i18n";

type SourceKind = "book" | "web" | "paper" | "thought";

const SOURCE_LABEL: Record<SourceKind, string> = {
  book: "书籍",
  web: "网页",
  paper: "论文",
  thought: "自己的想法",
};

/** 从书、网页、论文或自己的笔记里摘一条，存成素材场里的素材节点。 */
export function CollectMaterialsDialog({
  open,
  onClose,
  novelId,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  novelId: string;
  onCreated?: () => void;
}) {
  const tr = useT();
  const { toast } = useToast();
  const [source, setSource] = React.useState<SourceKind>("book");
  const [title, setTitle] = React.useState("");
  const [link, setLink] = React.useState("");
  const [body, setBody] = React.useState("");
  const [tags, setTags] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [fetching, setFetching] = React.useState(false);
  const fileRef = React.useRef<HTMLInputElement | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setSource("book");
    setTitle("");
    setLink("");
    setBody("");
    setTags("");
    setError(null);
  }, [open]);

  const fetchWeb = async () => {
    if (!link.trim()) return;
    setFetching(true);
    setError(null);
    try {
      const material = await apiPost<{ title: string; text: string }>("/api/materials/web", { url: link.trim() });
      if (!title.trim()) setTitle(material.title);
      setBody(material.text.slice(0, 20000));
      toast({ title: tr("已抓取正文"), description: tr("确认没问题再存进素材场。") });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tr("抓取失败"));
    } finally {
      setFetching(false);
    }
  };

  const readFile = async (file: File) => {
    setFetching(true);
    setError(null);
    try {
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      let binary = "";
      for (let index = 0; index < bytes.length; index += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
      }
      const material = await apiPost<{ title: string; text: string }>("/api/materials/file", { name: file.name, data: btoa(binary) });
      if (!title.trim()) setTitle(material.title);
      setBody(material.text.slice(0, 20000));
      if (!link.trim()) setLink(file.name);
      toast({ title: tr("已读取文件"), description: tr("确认摘录后存入素材场。") });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tr("读取失败"));
    } finally {
      setFetching(false);
    }
  };

  const submit = async () => {
    if (!body.trim()) {
      setError(tr("先写点摘录或想法，再存进素材场。"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const graph = await apiGet<{ nodes: Array<{ id: string; body?: string }> }>(`/api/novels/${novelId}/graph`);
      const index = graph.nodes.length;
      const normalized = body.trim();
      if (graph.nodes.some((node) => (node.body ?? "").trim() === normalized)) {
        toast({ title: tr("素材场里已有相同内容"), description: tr("没有重复添加。"), tone: "info" });
        onClose();
        return;
      }
      await apiPost("/api/nodes", {
        novelId,
        kind: "note",
        title: title.trim() || body.trim().slice(0, 24),
        body: body.trim(),
        tags: tags.split(/[，,、\s]+/).map((tag) => tag.trim()).filter(Boolean).slice(0, 8),
        source: `${source}:${link.trim() || title.trim()}`,
        x: 40 + (index % 4) * 280,
        y: 820 + Math.floor(index / 4) * 160,
      });
      toast({ title: tr("已存进素材场"), description: tr("打开素材场就能看到它，顺手连一条线。"), tone: "success" });
      onCreated?.();
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tr("保存失败"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={tr("搜集素材")}
      description={tr("书里读到的、网上看到的、论文里的，先摘一段存进来；素材场负责把它们连成结构。")}
      width={560}
      footer={
        <div className="flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-1.5 text-[11.5px] text-ink-3">
            <BookMarked className="size-3.5" />
            {tr("来源会一起记下来，方便日后核引用。")}
          </span>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={onClose}>{tr("取消")}</Button>
            <Button variant="primary" loading={busy} onClick={() => void submit()}>{tr("存进素材场")}</Button>
          </div>
        </div>
      }
    >
      <div className="space-y-3">
        <div className="grid gap-2 @min-[480px]:grid-cols-2">
          <Select
            label={tr("来源")}
            value={source}
            onChange={(event) => setSource(event.target.value as SourceKind)}
            options={(Object.keys(SOURCE_LABEL) as SourceKind[]).map((key) => ({ value: key, label: tr(SOURCE_LABEL[key]) }))}
          />
          <Input label={tr("标题")} value={title} onChange={(event) => setTitle(event.target.value)} placeholder={tr("书名、文章名，或一句话概括")} />
        </div>
        {source === "web" || source === "paper" ? (
          <div className="flex items-end gap-2">
            <Input label={tr("链接（可选）")} value={link} onChange={(event) => setLink(event.target.value)} placeholder="https://" className="flex-1" />
            <Button size="sm" variant="secondary" loading={fetching} onClick={() => void fetchWeb()} disabled={!link.trim()}>
              <Globe className="mr-1.5 size-3.5" />
              {tr("抓取正文")}
            </Button>
          </div>
        ) : null}
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11.5px] text-ink-3">{tr("也可以从 .txt / .md / .epub 文件里读一段")}</span>
          <Button size="sm" variant="ghost" onClick={() => fileRef.current?.click()} loading={fetching}>
            <FileUp className="mr-1.5 size-3.5" />
            {tr("从文件读取")}
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept=".txt,.md,.markdown,.epub"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void readFile(file);
              event.target.value = "";
            }}
          />
        </div>
        <Textarea
          label={tr("摘录 / 想法")}
          hint={tr("直接粘贴原文或写下你想到的场景；这里是以后写进正文的原料。")}
          value={body}
          onChange={(event) => setBody(event.target.value)}
          rows={6}
          className="min-h-32"
          placeholder={tr("例如：老周在码头捡到一封没有署名的信，信封上的潮气还没干。")}
        />
        <Input label={tr("标签（可选）")} value={tags} onChange={(event) => setTags(event.target.value)} placeholder={tr("用逗号分隔，如：码头，信，悬念")} />
        {error ? <p className="text-[12px] text-danger">{error}</p> : null}
      </div>
    </Dialog>
  );
}
