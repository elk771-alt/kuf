"use client";

import * as React from "react";
import { ArrowLeft, ArrowRight, Loader2, Sparkles, Trash2 } from "lucide-react";
import { Button, Dialog, IconButton, Input, Spinner, Textarea, useToast } from "@/components/ui/kit";
import { apiPost } from "@/lib/client/api";
import { useT } from "@/lib/i18n";
import type { Fragment } from "@/lib/db/fragments";
import type { FragmentCluster, OutlinePlan } from "@/lib/story-assembly";
import { STORY_STRUCTURES } from "@/lib/story-structures";
import { useLocale } from "@/lib/i18n";

interface AssemblyWizardProps {
  open: boolean;
  onClose: () => void;
  novelId: string;
  fragments: Fragment[];
  onApplied: () => void;
}

type Step = "structure" | "clusters" | "outline";

/** 碎片 → 事件卡 → 章纲 → 落库。每一步都可改、可重来，写入前不碰正文。 */
export function AssemblyWizard({ open, onClose, novelId, fragments, onApplied }: AssemblyWizardProps) {
  const tr = useT();
  const locale = useLocale();
  const { toast } = useToast();
  const [step, setStep] = React.useState<Step>("structure");
  const [structureId, setStructureId] = React.useState("three-act");
  const [clusters, setClusters] = React.useState<FragmentCluster[]>([]);
  const [plan, setPlan] = React.useState<OutlinePlan | null>(null);
  const [busy, setBusy] = React.useState<"cluster" | "outline" | "apply" | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    setStep("structure");
    setClusters([]);
    setPlan(null);
    setError(null);
  }, [open]);

  const usable = React.useMemo(() => fragments.filter((fragment) => fragment.status !== "archived").slice(0, 40), [fragments]);

  async function buildClusters(): Promise<void> {
    setBusy("cluster");
    setError(null);
    try {
      const data = await apiPost<{ clusters: FragmentCluster[] }>("/api/ai/fragments/cluster", {
        novelId,
        fragmentIds: usable.map((fragment) => fragment.id),
        locale,
      });
      setClusters(data.clusters);
      setStep("clusters");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(null);
    }
  }

  async function buildOutline(): Promise<void> {
    setBusy("outline");
    setError(null);
    try {
      const data = await apiPost<{ plan: OutlinePlan }>("/api/ai/story/outline", {
        novelId,
        structureId,
        clusters,
        locale,
      });
      setPlan(data.plan);
      setStep("outline");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(null);
    }
  }

  async function apply(): Promise<void> {
    if (!plan) return;
    setBusy("apply");
    setError(null);
    try {
      const result = await apiPost<{ volumes: number; chapters: number; scenes: number }>(`/api/novels/${novelId}/outline/apply`, { plan });
      toast({
        title: tr("章纲已写入项目"),
        description: tr("新增 {volumes} 卷、{chapters} 章、{scenes} 个场景。", { volumes: result.volumes, chapters: result.chapters, scenes: result.scenes }),
        tone: "success",
      });
      onApplied();
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(null);
    }
  }

  const structure = STORY_STRUCTURES.find((item) => item.id === structureId) ?? STORY_STRUCTURES[0];
  const stepIndex = step === "structure" ? 1 : step === "clusters" ? 2 : 3;
  const chapterCount = plan?.volumes.reduce((sum, volume) => sum + volume.chapters.length, 0) ?? 0;

  return (
    <Dialog open={open} onClose={onClose} width={760} title={tr("碎片整理成故事")} description={tr("第 {step}/3 步 · 只写结构，不改正文", { step: stepIndex })}>
      <div className="space-y-4">
        {error ? <p className="rounded-md border border-danger/40 bg-danger/5 px-3 py-2 text-[12.5px] text-danger">{error}</p> : null}

        {step === "structure" ? (
          <div className="space-y-3">
            <p className="text-[12.5px] leading-5 text-ink-3">
              {tr("先选一个叙事骨架。结构只决定事件的先后作用和章节节奏，人物和情节仍来自你的碎片。")}
            </p>
            <div className="grid gap-2 @min-[560px]:grid-cols-2">
              {STORY_STRUCTURES.map((item) => {
                const active = item.id === structureId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setStructureId(item.id)}
                    className={
                      active
                        ? "rounded-lg border border-accent/60 bg-accent/5 p-3 text-left"
                        : "rounded-lg border border-line bg-surface p-3 text-left hover:border-line-strong"
                    }
                  >
                    <p className="text-[13px] font-medium text-ink">{locale === "en" ? item.en : item.zh}</p>
                    <p className="mt-1 text-[11.5px] leading-4 text-ink-3">{item.hint}</p>
                    <p className="mt-1.5 text-[10.5px] text-ink-4">
                      {item.beats.length} {tr("个节拍")}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        {step === "clusters" ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <p className="text-[12.5px] text-ink-3">{tr("共整理出 {count} 张事件卡，可直接改标题和概括。", { count: clusters.length })}</p>
              <Button variant="ghost" size="sm" onClick={buildClusters} disabled={busy !== null}>
                {busy === "cluster" ? <Spinner /> : <Sparkles className="size-3.5" />}
                {tr("重新整理")}
              </Button>
            </div>
            <div className="max-h-[52vh] space-y-2 overflow-y-auto pr-1">
              {clusters.map((cluster, index) => (
                <div key={`${cluster.title}-${index}`} className="rounded-lg border border-line bg-surface p-3">
                  <div className="flex items-start gap-2">
                    <span className="mt-2 text-[10.5px] text-ink-4">{index + 1}</span>
                    <div className="min-w-0 flex-1 space-y-2">
                      <Input
                        value={cluster.title}
                        aria-label={tr("事件标题")}
                        onChange={(event) =>
                          setClusters((items) => items.map((item, i) => (i === index ? { ...item, title: event.target.value } : item)))
                        }
                      />
                      <Textarea
                        value={cluster.summary}
                        rows={2}
                        aria-label={tr("事件概括")}
                        onChange={(event) =>
                          setClusters((items) => items.map((item, i) => (i === index ? { ...item, summary: event.target.value } : item)))
                        }
                      />
                      <div className="flex flex-wrap gap-1.5 text-[10.5px] text-ink-4">
                        {cluster.characters.map((name) => (
                          <span key={name} className="rounded bg-surface-2 px-1.5 py-0.5">
                            {name}
                          </span>
                        ))}
                        {cluster.places.map((place) => (
                          <span key={place} className="rounded bg-surface-2 px-1.5 py-0.5">
                            {place}
                          </span>
                        ))}
                        <span>
                          {cluster.fragmentIds.length} {tr("条碎片")}
                        </span>
                      </div>
                    </div>
                    <IconButton
                      label={tr("移除这张事件卡")}
                      onClick={() => setClusters((items) => items.filter((_, i) => i !== index))}
                    >
                      <Trash2 className="size-3.5" />
                    </IconButton>
                  </div>
                </div>
              ))}
            </div>
            <p className="text-[11.5px] leading-4 text-ink-3">
              {tr("结构「{name}」：{beats}", {
                name: locale === "en" ? structure.en : structure.zh,
                beats: structure.beats.map((beat) => (locale === "en" ? beat.en : beat.zh)).join(" → "),
              })}
            </p>
          </div>
        ) : null}

        {step === "outline" && plan ? (
          <div className="space-y-3">
            <p className="text-[12.5px] text-ink-3">
              {tr("章纲预览：{volumes} 卷 / {chapters} 章。写入后仍可逐章改。", { volumes: plan.volumes.length, chapters: chapterCount })}
            </p>
            <div className="max-h-[52vh] space-y-3 overflow-y-auto pr-1">
              {plan.volumes.map((volume, volumeIndex) => (
                <div key={`${volume.title}-${volumeIndex}`} className="rounded-lg border border-line bg-surface p-3">
                  <p className="text-[13px] font-medium text-ink">{volume.title}</p>
                  <div className="mt-2 space-y-2">
                    {volume.chapters.map((chapter, chapterIndex) => (
                      <div key={`${chapter.title}-${chapterIndex}`} className="rounded-md border border-line/70 p-2">
                        <p className="text-[12.5px] text-ink">{chapter.title}</p>
                        <p className="mt-1 text-[11.5px] leading-4 text-ink-3">{chapter.summary || chapter.goal}</p>
                        {chapter.conflict ? <p className="mt-1 text-[11px] text-ink-4">{tr("冲突：{value}", { value: chapter.conflict })}</p> : null}
                        {chapter.scenes.length > 0 ? (
                          <p className="mt-1 text-[11px] text-ink-4">
                            {tr("场景：{value}", { value: chapter.scenes.map((scene) => scene.title).filter(Boolean).join(" / ") })}
                          </p>
                        ) : null}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        <div className="flex items-center justify-between gap-2 border-t border-line pt-3">
          <Button
            variant="ghost"
            onClick={() => {
              if (step === "outline") setStep("clusters");
              else if (step === "clusters") setStep("structure");
              else onClose();
            }}
            disabled={busy !== null}
          >
            <ArrowLeft className="size-3.5" />
            {step === "structure" ? tr("取消") : tr("上一步")}
          </Button>
          {step === "structure" ? (
            <Button onClick={buildClusters} disabled={busy !== null || usable.length === 0}>
              {busy === "cluster" ? <Spinner /> : null}
              {busy === "cluster" ? tr("正在整理…") : tr("开始整理")}
              <ArrowRight className="size-3.5" />
            </Button>
          ) : step === "clusters" ? (
            <Button onClick={buildOutline} disabled={busy !== null || clusters.length === 0}>
              {busy === "outline" ? <Loader2 className="size-3.5 animate-spin" /> : null}
              {busy === "outline" ? tr("正在生成章纲…") : tr("生成章纲")}
              <ArrowRight className="size-3.5" />
            </Button>
          ) : (
            <Button onClick={apply} disabled={busy !== null || !plan}>
              {busy === "apply" ? <Spinner /> : null}
              {busy === "apply" ? tr("正在写入…") : tr("写入项目")}
            </Button>
          )}
        </div>
        {usable.length === 0 ? <p className="text-[11.5px] text-ink-3">{tr("先录入或导入一些碎片，再来整理。")}</p> : null}
      </div>
    </Dialog>
  );
}
