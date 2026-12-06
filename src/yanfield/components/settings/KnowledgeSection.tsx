"use client";

import * as React from "react";
import { BookMarked, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { Button, Card, ConfirmDialog, Dialog, EmptyState, IconButton, Input, Spinner, Textarea, useToast } from "@/components/ui/kit";
import { apiDelete, apiPatch, apiPost, useApi } from "@/lib/client/api";
import { useT } from "@/lib/i18n";
import type { KnowledgeEntry } from "@/lib/knowledge";

interface KnowledgeResponse {
  items: KnowledgeEntry[];
}

/** 设置 · 知识库：跨作品的词条，起草时按条引用。 */
export function KnowledgeSection() {
  const tr = useT();
  const { toast } = useToast();
  const [query, setQuery] = React.useState("");
  const { data, refresh, loading } = useApi<KnowledgeResponse>("/api/knowledge");
  const [editing, setEditing] = React.useState<KnowledgeEntry | "new" | null>(null);
  const [deleting, setDeleting] = React.useState<KnowledgeEntry | null>(null);

  const items = (data?.items ?? []).filter((entry) => {
    const needle = query.trim().toLowerCase();
    if (!needle) return true;
    return `${entry.title}\n${entry.body}\n${entry.tags.join(" ")}`.toLowerCase().includes(needle);
  });

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-[13.5px] font-medium text-ink">{tr("知识库")}</h3>
            <p className="mt-1 max-w-xl text-[12px] leading-5 text-ink-3">
              {tr("跨作品复用的设定、资料和判断。起草时可以按条引用，让生成带上你的知识，而不是通用套话。")}
            </p>
          </div>
          <Button onClick={() => setEditing("new")}>
            <Plus className="size-4" />
            {tr("新建词条")}
          </Button>
        </div>
        <div className="mt-3 flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-4" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={tr("搜索标题、内容或标签")}
              className="pl-8"
            />
          </div>
          <span className="shrink-0 text-[11.5px] text-ink-3">{tr("共 {count} 条", { count: items.length })}</span>
        </div>
      </Card>

      {loading ? (
        <Card className="flex items-center justify-center p-10">
          <Spinner className="size-5 text-ink-3" />
        </Card>
      ) : items.length === 0 ? (
        <Card className="p-2">
          <EmptyState
            icon={<BookMarked className="size-5" />}
            title={query ? tr("没有匹配的词条") : tr("知识库还是空的")}
            description={query ? tr("换个关键词试试。") : tr("把常用的人物设定、行业常识、引用材料存进来，起草时就能引用。")}
            action={query ? undefined : <Button onClick={() => setEditing("new")}>{tr("新建第一条")}</Button>}
          />
        </Card>
      ) : (
        <div className="space-y-2">
          {items.map((entry) => (
            <Card key={entry.id} className="p-3.5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-medium text-ink">{entry.title}</p>
                  {entry.body ? <p className="mt-0.5 line-clamp-2 text-[12px] leading-5 text-ink-3">{entry.body}</p> : null}
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    {entry.tags.map((tag) => (
                      <span key={tag} className="rounded bg-surface-2 px-1.5 py-0.5 text-[10.5px] text-ink-3">
                        {tag}
                      </span>
                    ))}
                    {entry.source ? <span className="text-[10.5px] text-ink-4">{entry.source}</span> : null}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
                  <IconButton label={tr("编辑")} onClick={() => setEditing(entry)}>
                    <Pencil className="size-3.5" />
                  </IconButton>
                  <IconButton label={tr("删除")} onClick={() => setDeleting(entry)}>
                    <Trash2 className="size-3.5" />
                  </IconButton>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      <KnowledgeDialog
        entry={editing}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
          refresh();
        }}
      />

      <ConfirmDialog
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        title={tr("删除这条知识？")}
        description={deleting ? tr("「{title}」会从知识库移除，已写进正文的内容不受影响。", { title: deleting.title }) : undefined}
        danger
        confirmText={tr("删除")}
        onConfirm={async () => {
          if (!deleting) return;
          await apiDelete(`/api/knowledge/${deleting.id}`);
          toast({ title: tr("已删除词条") });
          setDeleting(null);
          refresh();
        }}
      />
    </div>
  );
}

function KnowledgeDialog({ entry, onClose, onSaved }: { entry: KnowledgeEntry | "new" | null; onClose: () => void; onSaved: () => void }) {
  const tr = useT();
  const { toast } = useToast();
  const [title, setTitle] = React.useState("");
  const [body, setBody] = React.useState("");
  const [tags, setTags] = React.useState("");
  const [source, setSource] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const open = entry !== null;

  React.useEffect(() => {
    if (!entry) return;
    setError(null);
    if (entry === "new") {
      setTitle("");
      setBody("");
      setTags("");
      setSource("");
    } else {
      setTitle(entry.title);
      setBody(entry.body);
      setTags(entry.tags.join("，"));
      setSource(entry.source);
    }
  }, [entry]);

  const save = async () => {
    if (!title.trim()) {
      setError(tr("标题不能为空"));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const payload = {
        title: title.trim(),
        body,
        tags: tags.split(/[，,、]/).map((tag) => tag.trim()).filter(Boolean),
        source: source.trim(),
      };
      if (entry === "new") await apiPost("/api/knowledge", payload);
      else if (entry) await apiPatch(`/api/knowledge/${entry.id}`, payload);
      toast({ title: tr("已保存词条") });
      onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tr("保存失败"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={entry === "new" ? tr("新建知识词条") : tr("编辑知识词条")}
      description={tr("一条只讲一件事，起草时最好用。")}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{tr("取消")}</Button>
          <Button onClick={() => void save()} disabled={saving}>
            {saving ? <Spinner className="size-4" /> : null}
            {tr("保存")}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Input label={tr("标题")} value={title} onChange={(event) => setTitle(event.target.value)} maxLength={80} autoFocus />
        <Textarea label={tr("内容")} value={body} onChange={(event) => setBody(event.target.value)} maxLength={20000} className="min-h-36" />
        <Input label={tr("标签")} hint={tr("用逗号分隔，例如：人物，行业常识")} value={tags} onChange={(event) => setTags(event.target.value)} />
        <Input label={tr("来源")} hint={tr("书名、网址或你的判断，方便日后核对")} value={source} onChange={(event) => setSource(event.target.value)} />
        {error ? <p className="text-[12px] text-danger">{error}</p> : null}
      </div>
    </Dialog>
  );
}
