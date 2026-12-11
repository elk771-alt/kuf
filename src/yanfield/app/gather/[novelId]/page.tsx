"use client";

import * as React from "react";
import { ExternalLink, Eye, FilePlus2, Globe, Loader2, Search, Square, Trash2 } from "lucide-react";
import AppShell from "@/components/layout/AppShell";
import { CollectMaterialsDialog } from "@/components/library/CollectMaterialsDialog";
import { Badge, Button, EmptyState, Select, Sheet, Spinner, Textarea, useToast } from "@/components/ui/kit";
import { apiGet, apiPatch, apiPost, notifyDataChanged, streamMaterialSearch, useApi } from "@/lib/client/api";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/ui/cn";
import type { MaterialCategory, MaterialSearch, MaterialSearchDetail, MaterialSearchEvent, MaterialSearchItem } from "@/lib/types";

interface SkillsPayload {
  skills: { name: string; description: string; dir: string }[];
  browser: { available: boolean; name: string; path: string };
  webreaper: { available: boolean };
  crawler: { name: string; description: string; dir: string } | null;
  repo: string;
}

const TARGETS = [8, 12, 18, 24];

const CATEGORIES: { value: MaterialCategory; label: string }[] = [
  { value: "article", label: "网页文章" },
  { value: "news", label: "新闻" },
  { value: "academic", label: "学术材料" },
  { value: "video", label: "视频" },
];

function when(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

/** 全网搜集素材：检索、翻拣、把有用的存进这本书的素材池。 */
export default function GatherPage({ novelId }: { novelId: string }) {
  const tr = useT();
  const { toast } = useToast();
  const base = `/api/novels/${novelId}/material-search`;
  const history = useApi<{ searches: MaterialSearch[] }>(base);
  const skills = useApi<SkillsPayload>("/api/material-search/skills");

  const [query, setQuery] = React.useState("");
  const [target, setTarget] = React.useState(12);
  const [categories, setCategories] = React.useState<MaterialCategory[]>(["article", "news", "academic"]);
  const [running, setRunning] = React.useState(false);
  const [statusText, setStatusText] = React.useState("");
  const [searchId, setSearchId] = React.useState<string | null>(null);
  const [summary, setSummary] = React.useState("");
  const [items, setItems] = React.useState<Map<string, MaterialSearchItem>>(new Map());
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [pasting, setPasting] = React.useState<string | null>(null);
  const [pasteText, setPasteText] = React.useState("");
  const [installing, setInstalling] = React.useState(false);
  const [installingWeb, setInstallingWeb] = React.useState(false);
  const [collectOpen, setCollectOpen] = React.useState(false);
  const [preview, setPreview] = React.useState<MaterialSearchItem | null>(null);
  const [previewView, setPreviewView] = React.useState<"reader" | "page">("reader");

  const openPreview = (item: MaterialSearchItem) => {
    setPreview(item);
    setPreviewView(item.content ? "reader" : "page");
  };
  const abortRef = React.useRef<AbortController | null>(null);

  React.useEffect(() => () => abortRef.current?.abort(), []);

  const upsert = (item: MaterialSearchItem) => {
    setItems((prev) => new Map(prev).set(item.id, item));
  };

  const start = async () => {
    const text = query.trim();
    if (text.length < 2) {
      toast({ title: tr("请先写下要搜集什么"), tone: "error" });
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setItems(new Map());
    setSelected(new Set());
    setSummary("");
    setSearchId(null);
    setStatusText(tr("正在规划检索方向…"));
    try {
      await streamMaterialSearch(
        novelId,
        { query: text, target, categories },
        {
          signal: controller.signal,
          onEvent: (event: MaterialSearchEvent) => {
            if (event.type === "status") setStatusText(event.text);
            else if (event.type === "query") setStatusText(tr("正在检索：{q}", { q: event.text }));
            else if (event.type === "item") {
              setSearchId(event.item.searchId);
              upsert(event.item);
            } else if (event.type === "done") {
              setSearchId(event.searchId);
              setSummary(event.summary);
              setStatusText("");
              void history.refresh();
            } else if (event.type === "error") {
              toast({ title: tr("检索中断"), description: event.message, tone: "error" });
              setStatusText("");
            }
          },
        },
      );
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) {
        toast({ title: tr("检索失败"), description: error instanceof Error ? error.message : undefined, tone: "error" });
      }
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  };

  const stop = () => {
    abortRef.current?.abort();
    setRunning(false);
    setStatusText(tr("已停止"));
  };

  const openSearch = async (id: string) => {
    if (running) return;
    try {
      const result = await apiGet<{ search: MaterialSearchDetail }>(`${base}/${id}`);
      setSearchId(result.search.id);
      setItems(new Map(result.search.items.map((item) => [item.id, item])));
      setSelected(new Set());
      setSummary(result.search.summary);
      setQuery(result.search.query);
      setStatusText(result.search.status === "done" ? "" : tr("上次检索未完成"));
    } catch (error) {
      toast({ title: tr("打开检索记录失败"), description: error instanceof Error ? error.message : undefined, tone: "error" });
    }
  };

  const list = [...items.values()].filter((item) => item.status !== "dismissed");
  const savedCount = list.filter((item) => item.status === "saved").length;
  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const saveSelected = async () => {
    if (!searchId || !selected.size) return;
    try {
      const ids = [...selected];
      const result = await apiPost<{ saved: number; skipped: number }>(`${base}/${searchId}/save`, { ids });
      toast({ title: tr("已加入素材池（{n} 条）", { n: result.saved }), description: result.skipped ? tr("{n} 条没有正文，已跳过", { n: result.skipped }) : undefined });
      setSelected(new Set());
      notifyDataChanged("materials");
      void openSearch(searchId);
    } catch (error) {
      toast({ title: tr("加入素材池失败"), description: error instanceof Error ? error.message : undefined, tone: "error" });
    }
  };

  const dismiss = async (item: MaterialSearchItem) => {
    try {
      const result = await apiPatch<{ item: MaterialSearchItem }>(`${base}/${item.searchId}/items/${item.id}`, { status: "dismissed" });
      upsert(result.item);
    } catch (error) {
      toast({ title: tr("操作失败"), description: error instanceof Error ? error.message : undefined, tone: "error" });
    }
  };

  const savePaste = async () => {
    if (!pasting) return;
    const target = items.get(pasting);
    if (!target || !pasteText.trim()) return;
    try {
      const result = await apiPatch<{ item: MaterialSearchItem }>(`${base}/${target.searchId}/items/${target.id}`, { content: pasteText });
      upsert(result.item);
      setPasting(null);
      setPasteText("");
      toast({ title: tr("正文已补上") });
    } catch (error) {
      toast({ title: tr("保存失败"), description: error instanceof Error ? error.message : undefined, tone: "error" });
    }
  };

  const installWebReaper = async () => {
    setInstallingWeb(true);
    try {
      const result = await apiPost<{ installed: { name: string }[]; browser: boolean }>("/api/material-search/skills", { tool: "webreaper", confirm: true });
      toast({
        title: tr("已安装 WebReaper"),
        description: result.browser ? tr("自带浏览器也装好了，直接就能抓。") : tr("浏览器没装成功，直连页面照样能抓；需要时再装一次即可。"),
      });
      void skills.refresh();
    } catch (error) {
      toast({ title: tr("安装失败"), description: error instanceof Error ? error.message : undefined, tone: "error" });
    } finally {
      setInstallingWeb(false);
    }
  };

  const installSkill = async () => {
    setInstalling(true);
    try {
      const result = await apiPost<{ installed: { name: string }[] }>("/api/material-search/skills", { confirm: true });
      toast({ title: tr("已安装抓取技能：{name}", { name: result.installed.map((skill) => skill.name).join("、") }) });
      void skills.refresh();
    } catch (error) {
      toast({ title: tr("安装失败"), description: error instanceof Error ? error.message : undefined, tone: "error" });
    } finally {
      setInstalling(false);
    }
  };

  return (
    <AppShell novelId={novelId} active="gather">
      <div className="flex w-full flex-col gap-4 px-4 py-4 sm:px-6 sm:py-6">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-xl font-semibold text-ink">{tr("搜集素材")}</h1>
            <p className="mt-1 max-w-2xl text-sm leading-6 text-ink-2">
              {tr("按主题检索中英文资料，或自己摘一段，挑有用的存进这本书的素材池。")}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Button variant="secondary" onClick={() => setCollectOpen(true)}>
              <FilePlus2 className="mr-1 h-4 w-4" />
              {tr("手动添加素材")}
            </Button>
          </div>
        </header>

        {skills.data && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface-2 px-3 py-2 text-xs text-ink-2">
            <Globe className="h-3.5 w-3.5 shrink-0" />
            {skills.data.webreaper.available ? (
              <span className="min-w-0 flex-1">{tr("抓取通道：直连 → WebReaper 渲染 → 阅读器兜底，已启用。")}</span>
            ) : (
              <>
                <span className="min-w-0 flex-1">{tr("还没装网页渲染工具。装一个 WebReaper（约 6MB），被反爬拦住的站点也能抓到正文。")}</span>
                <Button variant="secondary" size="sm" disabled={installingWeb} onClick={() => void installWebReaper()}>
                  {installingWeb ? <Spinner className="mr-1 h-3.5 w-3.5" /> : null}
                  {tr("安装 WebReaper")}
                </Button>
              </>
            )}
          </div>
        )}
        {skills.data && !skills.data.browser.available && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface-2 px-3 py-2 text-xs text-ink-2">
            <Globe className="h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 flex-1">{tr("没检测到本机 Chrome/Edge，被反爬的站点只能拿到摘要；装一个 Chromium 系浏览器就能自动启用渲染抓取。")}</span>
          </div>
        )}
        {skills.data && skills.data.browser.available && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface-2 px-3 py-2 text-xs text-ink-2">
            <Globe className="h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 flex-1">{tr("抓取通道：直连 → 本机 {name} 渲染 → 阅读器兜底，已启用。", { name: skills.data.browser.name || "Chrome" })}</span>
          </div>
        )}
        {skills.data && !skills.data.crawler && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface-2 px-3 py-2 text-xs text-ink-2">
            <Globe className="h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 flex-1">{tr("没有检测到抓取技能，英文与付费站点可能只拿到摘要。")}</span>
            <Button size="sm" variant="secondary" loading={installing} onClick={installSkill}>
              {tr("安装抓取技能")}
            </Button>
          </div>
        )}

        <div className="grid min-h-0 gap-4 xl:grid-cols-[300px_minmax(0,1fr)]">
          <aside className="flex min-w-0 flex-col gap-3">
            <div className="rounded-xl border border-line bg-surface p-4">
              <Textarea
                label={tr("要找什么素材")}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={tr("例：热带雨林纪录片的历史、拍摄方法与代表作品")}
                rows={3}
                maxLength={200}
              />
              <div className="mt-3">
                <span className="text-[11px] font-medium text-ink-2">{tr("搜哪几类")}</span>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {CATEGORIES.map((option) => {
                    const on = categories.includes(option.value);
                    return (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={on}
                        onClick={() =>
                          setCategories((prev) =>
                            prev.includes(option.value)
                              ? prev.filter((value) => value !== option.value)
                              : [...prev, option.value],
                          )
                        }
                        className={cn(
                          "rounded-full border px-2.5 py-1 text-xs transition",
                          on ? "border-ink-3 bg-surface-2 font-medium text-ink" : "border-line text-ink-3 hover:text-ink-2",
                        )}
                      >
                        {tr(option.label)}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-end gap-2">
                <Select
                  label={tr("目标条数")}
                  value={String(target)}
                  onChange={(event) => setTarget(Number(event.target.value))}
                  options={TARGETS.map((value) => ({ value: String(value), label: String(value) }))}
                  className="w-28"
                />
                <span className="min-w-0 flex-1 text-[11px] leading-5 text-ink-3">
                  {tr("条数越多越慢，先小批量试。")}
                </span>
              </div>
              <div className="mt-3 flex flex-col gap-2">
                {running ? (
                  <Button variant="secondary" className="w-full" onClick={stop}>
                    <Square className="mr-1 h-3.5 w-3.5" />
                    {tr("停止")}
                  </Button>
                ) : (
                  <Button className="w-full" onClick={start} disabled={!query.trim()}>
                    <Search className="mr-1 h-3.5 w-3.5" />
                    {tr("开始搜集")}
                  </Button>
                )}
                {!categories.length && (
                  <span className="text-[11px] leading-5 text-danger">{tr("至少选一类再搜。")}</span>
                )}
              </div>
            </div>

            <div className="rounded-xl border border-line bg-surface p-3">
              <div className="mb-2 flex items-center justify-between gap-2 px-1">
                <span className="text-xs font-medium text-ink-2">{tr("检索历史")}</span>
                {history.loading && <Loader2 className="h-3 w-3 shrink-0 animate-spin text-ink-3" />}
              </div>
              <div className="flex max-h-[300px] flex-col gap-1 overflow-y-auto xl:max-h-[420px]">
                {(history.data?.searches ?? []).map((search) => (
                  <button
                    key={search.id}
                    type="button"
                    onClick={() => openSearch(search.id)}
                    className={cn(
                      "w-full rounded-lg px-2 py-2 text-left text-xs transition hover:bg-surface-2",
                      searchId === search.id ? "bg-surface-2 text-ink" : "text-ink-2",
                    )}
                  >
                    <span className="line-clamp-1 block font-medium">{search.query}</span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-ink-3">
                      <span>{when(search.createdAt)}</span>
                      {search.status === "running" && <Badge tone="gold">{tr("进行中")}</Badge>}
                      {search.status === "error" && <Badge tone="danger">{tr("失败")}</Badge>}
                    </span>
                  </button>
                ))}
                {!history.loading && !(history.data?.searches ?? []).length && (
                  <p className="px-2 py-6 text-center text-xs text-ink-3">{tr("还没有检索记录")}</p>
                )}
              </div>
            </div>
          </aside>

          <section className="flex min-w-0 flex-col gap-3">
            {(running || statusText) && (
              <div className="flex items-center gap-2 rounded-lg border border-line bg-surface-2 px-3 py-2 text-xs text-ink-2">
                {running && <Spinner size="sm" />}
                <span className="min-w-0 flex-1 truncate">{statusText}</span>
                {list.length > 0 && <span className="shrink-0 text-ink-3">{tr("{n} 条", { n: list.length })}</span>}
              </div>
            )}

            {summary && (
              <div className="rounded-xl border border-line bg-surface p-4 text-sm leading-6 text-ink-2">{summary}</div>
            )}

            {list.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setSelected(new Set(list.filter((item) => item.status !== "saved").map((item) => item.id)))}
                >
                  {tr("全选")}
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setSelected(new Set())}>
                  {tr("清空选择")}
                </Button>
                <Button size="sm" onClick={saveSelected} disabled={!selected.size || !searchId}>
                  {tr("加入素材池（{n}）", { n: selected.size })}
                </Button>
                <span className="text-xs text-ink-3">{tr("已入库 {n} 条", { n: savedCount })}</span>
              </div>
            )}

            {!list.length && !running && (
              <EmptyState
                icon={<Globe className="h-6 w-6" />}
                title={tr("还没有检索结果")}
                description={tr("写一个主题，点「开始搜集」。结果会边搜边出现，可以先挑，再一起存进素材池。")}
              />
            )}

            <div className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
              {list.map((item) => (
                <article
                  key={item.id}
                  className={cn(
                    "flex min-h-[180px] min-w-0 flex-col gap-2 overflow-hidden rounded-xl border p-3 transition",
                    selected.has(item.id) ? "border-ink-3 bg-surface-2" : "border-line bg-surface",
                  )}
                >
                  <div className="flex min-w-0 items-start gap-2">
                    <input
                      type="checkbox"
                      aria-label={tr("选择这条素材")}
                      className="mt-1 h-4 w-4 shrink-0 accent-[var(--ink)]"
                      checked={selected.has(item.id)}
                      disabled={item.status === "saved"}
                      onChange={() => toggle(item.id)}
                    />
                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => openPreview(item)}
                        className="block w-full text-left"
                      >
                        <h3 className="line-clamp-2 break-words text-sm font-medium leading-5 text-ink hover:underline">{item.title}</h3>
                      </button>
                      {item.titleOriginal && item.titleOriginal !== item.title && (
                        <p className="mt-0.5 line-clamp-1 break-words text-[11px] text-ink-3">{item.titleOriginal}</p>
                      )}
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-ink-3">
                        {item.site && <span className="truncate">{item.site}</span>}
                        {item.publishedAt && <span>{item.publishedAt.slice(0, 10)}</span>}
                        {item.paywalled && <Badge tone="gold">{tr("需付费/登录")}</Badge>}
                        {item.status === "saved" && <Badge tone="jade">{tr("已入库")}</Badge>}
                        {!item.content && <Badge tone="danger">{tr("只有摘要")}</Badge>}
                      </div>
                    </div>
                  </div>
                  {(item.snippet || item.content) && (
                    <p className="line-clamp-3 whitespace-pre-line break-words text-xs leading-5 text-ink-2">
                      {(item.snippet || item.content).slice(0, 240)}
                    </p>
                  )}
                  <div className="mt-auto flex flex-wrap items-center gap-1 pt-1">
                    <button
                      type="button"
                      onClick={() => openPreview(item)}
                      className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-ink-2 hover:bg-surface-2"
                    >
                      <Eye className="h-3 w-3" />
                      {tr("预览")}
                    </button>
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-ink-2 hover:bg-surface-2"
                    >
                      <ExternalLink className="h-3 w-3" />
                      {tr("打开原文")}
                    </a>
                    {!item.content && (
                      <button
                        type="button"
                        onClick={() => {
                          setPasting(item.id);
                          setPasteText("");
                        }}
                        className="rounded-md px-1.5 py-1 text-[11px] text-ink-2 hover:bg-surface-2"
                      >
                        {tr("补一段正文")}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void dismiss(item)}
                      className="ml-auto inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-ink-3 hover:bg-surface-2"
                    >
                      <Trash2 className="h-3 w-3" />
                      {tr("不要")}
                    </button>
                  </div>
                  {pasting === item.id && (
                    <div className="flex flex-col gap-2">
                      <Textarea
                        label={tr("把正文贴进来")}
                        rows={4}
                        value={pasteText}
                        onChange={(event) => setPasteText(event.target.value)}
                        placeholder={tr("从原文里复制一段，存进素材池后可以继续编辑")}
                      />
                      <div className="flex flex-wrap items-center gap-2">
                        <Button size="sm" onClick={() => void savePaste()}>
                          {tr("保存正文")}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setPasting(null)}>
                          {tr("取消")}
                        </Button>
                      </div>
                    </div>
                  )}
                </article>
              ))}
            </div>
          </section>
        </div>
      </div>

      <Sheet
        open={preview !== null}
        onClose={() => setPreview(null)}
        title={
          preview ? (
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="line-clamp-1 break-words text-sm font-semibold">{preview.title}</span>
              <span className="line-clamp-1 text-[11px] font-normal text-ink-3">{preview.site}</span>
            </span>
          ) : null
        }
        width="min(1040px, 94%)"
        footer={
          preview ? (
            <div className="flex w-full flex-wrap items-center gap-2">
              <a
                href={preview.url}
                target="_blank"
                rel="noreferrer noopener"
                className="inline-flex items-center gap-1 text-xs text-ink-2 hover:text-ink"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                {tr("在浏览器打开")}
              </a>
              <Button
                size="sm"
                className="ml-auto"
                onClick={() => {
                  toggle(preview.id);
                  setPreview(null);
                }}
                disabled={preview.status === "saved"}
              >
                {preview.status === "saved" ? tr("已入库") : selected.has(preview.id) ? tr("取消选择") : tr("选中这条")}
              </Button>
            </div>
          ) : null
        }
      >
        {preview && (
          <div className="flex h-full flex-col gap-2 p-3">
            <div className="flex flex-wrap items-center gap-1">
              <Button size="sm" variant={previewView === "reader" ? "secondary" : "ghost"} onClick={() => setPreviewView("reader")}>
                {tr("阅读视图")}
              </Button>
              <Button size="sm" variant={previewView === "page" ? "secondary" : "ghost"} onClick={() => setPreviewView("page")}>
                {tr("原网页")}
              </Button>
              {!preview.content && <Badge tone="danger">{tr("只有摘要")}</Badge>}
              {preview.paywalled && <Badge tone="gold">{tr("需付费/登录")}</Badge>}
            </div>
            {previewView === "reader" ? (
              <div className="flex-1 overflow-y-auto rounded-lg border border-line bg-surface p-5">
                {preview.content || preview.snippet ? (
                  <div className="mx-auto max-w-[72ch] whitespace-pre-line break-words text-[13.5px] leading-7 text-ink-2">
                    {preview.content || preview.snippet}
                  </div>
                ) : (
                  <p className="py-10 text-center text-xs text-ink-3">{tr("没有抓到正文，可以在卡片里「补一段正文」，或打开原文。")}</p>
                )}
              </div>
            ) : (
              <div className="flex min-h-0 flex-1 flex-col gap-2">
                <iframe
                  title={preview.title}
                  src={preview.url}
                  sandbox="allow-scripts allow-forms allow-popups"
                  referrerPolicy="no-referrer"
                  className="min-h-[320px] w-full flex-1 rounded-lg border border-line bg-white"
                />
                <p className="text-[11px] leading-5 text-ink-3">
                  {tr("不少站点禁止被嵌入，这里若是一片空白，请用「在浏览器打开」。")}
                </p>
              </div>
            )}
          </div>
        )}
      </Sheet>

      <CollectMaterialsDialog
        open={collectOpen}
        onClose={() => setCollectOpen(false)}
        novelId={novelId}
        onCreated={() => {
          void history.refresh();
          notifyDataChanged("materials");
          toast({ title: tr("素材已存进素材池") });
        }}
      />
    </AppShell>
  );
}
