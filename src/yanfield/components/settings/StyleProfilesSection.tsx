"use client";

import * as React from "react";
import { Check, Pencil, Plus, Trash } from "lucide-react";
import { Badge, Button, Card, ConfirmDialog, EmptyState, IconButton, Skeleton, useToast } from "@/components/ui/kit";
import { apiDelete, apiPatch, notifyDataChanged, useApi } from "@/lib/client/api";
import { useT } from "@/lib/i18n";
import type { StyleProfile } from "@/lib/style-profile";
import { StyleProfileDialog } from "./StyleProfileDialog";

interface StyleListResponse {
  items: StyleProfile[];
}

/** 设置 → 文风档案：一份生效的写作守则，跨作品注入生成请求。 */
export function StyleProfilesSection() {
  const tr = useT();
  const { toast } = useToast();
  const listApi = useApi<StyleListResponse>("/api/styles");
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<StyleProfile | null>(null);
  const [removing, setRemoving] = React.useState<StyleProfile | null>(null);
  const [deleting, setDeleting] = React.useState(false);
  const [activating, setActivating] = React.useState<string | null>(null);

  const items = listApi.data?.items ?? [];

  const openCreate = () => {
    setEditing(null);
    setDialogOpen(true);
  };

  const openEdit = (profile: StyleProfile) => {
    setEditing(profile);
    setDialogOpen(true);
  };

  const activate = async (profile: StyleProfile) => {
    if (profile.active) return;
    setActivating(profile.id);
    try {
      await apiPatch(`/api/styles/${profile.id}`, { active: true });
      await listApi.refresh();
      notifyDataChanged("styles");
    } catch (cause) {
      toast({
        title: tr("启用失败"),
        description: cause instanceof Error ? cause.message : tr("请稍后再试"),
        tone: "error",
      });
    } finally {
      setActivating(null);
    }
  };

  const remove = async () => {
    if (!removing) return;
    setDeleting(true);
    try {
      await apiDelete(`/api/styles/${removing.id}`);
      await listApi.refresh();
      notifyDataChanged("styles");
      toast({ title: tr("已删除"), description: tr("「{name}」已移除", { name: removing.name }), tone: "success" });
      setRemoving(null);
    } catch (cause) {
      toast({
        title: tr("删除失败"),
        description: cause instanceof Error ? cause.message : tr("请稍后再试"),
        tone: "error",
      });
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-serif text-lg text-ink">{tr("文风档案")}</h2>
          <p className="mt-1 text-[12px] leading-6 text-ink-3">
            {tr("贴入你自己的文章，由 AI 析出写作守则。只有一份档案生效，生成正文时会随上下文一起发给模型。")}
          </p>
        </div>
        <Button variant="primary" size="sm" icon={<Plus className="size-3.5" />} onClick={openCreate}>
          {tr("新建档案")}
        </Button>
      </div>

      {listApi.loading && !listApi.data ? (
        <div className="space-y-2">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Pencil className="size-5" aria-hidden />}
          title={tr("还没有文风档案")}
          description={tr("先建一份：贴上你满意的段落，分析后校对守则，之后每次写作都按这份风格来。")}
          action={
            <Button variant="primary" size="sm" icon={<Plus className="size-3.5" />} onClick={openCreate}>
              {tr("新建档案")}
            </Button>
          }
        />
      ) : (
        <div className="space-y-2">
          {items.map((profile) => (
            <Card key={profile.id} className="p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="truncate font-medium text-ink">{profile.name}</h3>
                    {profile.active ? <Badge tone="jade">{tr("生效中")}</Badge> : null}
                    {profile.sourceName ? <span className="text-[11.5px] text-ink-3">{profile.sourceName}</span> : null}
                  </div>
                  <p className="mt-1 line-clamp-2 text-[12px] leading-6 text-ink-3">
                    {profile.summary || profile.rules.split(/\r?\n/).filter(Boolean).slice(0, 2).join("；") || tr("（还没有析出守则）")}
                  </p>
                  {profile.traits.length > 0 ? (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {profile.traits.slice(0, 4).map((trait) => (
                        <Badge key={trait} tone="default">
                          {trait}
                        </Badge>
                      ))}
                      {profile.traits.length > 4 ? (
                        <span className="text-[11.5px] text-ink-3">+{profile.traits.length - 4}</span>
                      ) : null}
                    </div>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {profile.active ? (
                    <span className="flex items-center gap-1 text-[11.5px] text-jade">
                      <Check className="size-3.5" aria-hidden />
                      {tr("使用中")}
                    </span>
                  ) : (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => void activate(profile)}
                      disabled={activating === profile.id}
                    >
                      {activating === profile.id ? tr("启用中…") : tr("启用")}
                    </Button>
                  )}
                  <IconButton label={tr("编辑")} onClick={() => openEdit(profile)}>
                    <Pencil className="size-3.5" aria-hidden />
                  </IconButton>
                  <IconButton label={tr("删除")} onClick={() => setRemoving(profile)}>
                    <Trash className="size-3.5" aria-hidden />
                  </IconButton>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      <StyleProfileDialog
        open={dialogOpen}
        profile={editing}
        onClose={() => setDialogOpen(false)}
        onSaved={() => void listApi.refresh()}
      />

      <ConfirmDialog
        open={Boolean(removing)}
        title={tr("删除文风档案")}
        description={tr("「{name}」会被永久删除，已应用到正文的风格不受影响。", { name: removing?.name ?? "" })}
        confirmText={tr("删除")}
        danger
        loading={deleting}
        onConfirm={() => void remove()}
        onClose={() => setRemoving(null)}
      />
    </div>
  );
}
