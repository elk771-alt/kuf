"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeft, Boxes, Search, ChevronDown, ChevronRight, ClipboardPaste, Combine, Copy, FilePlus2, FileText, Folder, GitMerge, Layers, Link2, Maximize2, Minus, PencilLine, Plus, Scissors, Sparkles, Trash2, Ungroup } from "lucide-react";
import { useRouter } from "next/navigation";
import { Button, Dialog, IconButton, Input, Select, Spinner, Textarea, Tooltip, useToast } from "@/components/ui/kit";
import { apiDelete, apiGet, apiPatch, apiPost, notifyDataChanged, requestCompletion, streamAiTask, useApi } from "@/lib/client/api";
import { AssemblyWizard } from "@/components/fragments/AssemblyWizard";
import { WorkflowTabs } from "@/components/layout/WorkflowTabs";
import type { Fragment } from "@/lib/db/fragments";
import { useLocale, useT } from "@/lib/i18n";
import { cn } from "@/lib/ui/cn";
import type { GraphEdge, GraphNode, GraphPayload } from "@/lib/db/graph";
import { STORY_STRUCTURES } from "@/lib/story-structures";

const NODE_W = 220;
const NODE_H = 96;
const COLORS = ["", "#5b8def", "#3aa6a0", "#d19a3f", "#c2557d", "#7a6ff0"];

interface ViewState {
  x: number;
  y: number;
  k: number;
}

export function CanvasWorkbench({ novelId }: { novelId: string }) {
  const tr = useT();
  const locale = useLocale();
  const router = useRouter();
  const { toast } = useToast();
  const { data, loading, refresh } = useApi<GraphPayload>(novelId ? `/api/novels/${novelId}/graph` : null);
  const template = data?.template ?? { id: "novel", label: "小说", unitLabel: "章", groupLabel: "卷" };

  const [nodes, setNodes] = React.useState<GraphNode[]>([]);
  const [edges, setEdges] = React.useState<GraphEdge[]>([]);
  /** 展开的章节 → 正文段落（按需拉取，不落库） */
  const [expanded, setExpanded] = React.useState<Set<string>>(new Set());
  const [dragOffset, setDragOffset] = React.useState<Record<string, { dx: number; dy: number }>>({});
  const [chapterBlocks, setChapterBlocks] = React.useState<Record<string, { items: Array<{ id: string; ordinal: number; type: string; preview: string; text?: string }>; updatedAt: string }>>({});
  const [writeNodeId, setWriteNodeId] = React.useState<string | null>(null);
  const [writeChapterId, setWriteChapterId] = React.useState("");
  const [aiInstruction, setAiInstruction] = React.useState("");
  const [aiBusy, setAiBusy] = React.useState<"continue" | "polish" | null>(null);
  const [chapterOptions, setChapterOptions] = React.useState<Array<{ value: string; label: string }>>([]);
  React.useEffect(() => {
    if (!data) return;
    setNodes(data.nodes);
    setEdges(data.edges);
  }, [data]);

  const [view, setView] = React.useState<ViewState>({ x: 80, y: 60, k: 1 });
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [selectedEdge, setSelectedEdge] = React.useState<string | null>(null);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [marquee, setMarquee] = React.useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [connect, setConnect] = React.useState<{ from: string; kind: "order" | "relation"; x: number; y: number } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const viewportRef = React.useRef<HTMLDivElement | null>(null);
  const dragRef = React.useRef<
    | { mode: "node"; id: string; startX: number; startY: number; origin: Map<string, { x: number; y: number }> }
    | { mode: "pan"; startX: number; startY: number; viewX: number; viewY: number }
    | null
  >(null);

  const loadChapterBlocks = React.useCallback(async (chapterId: string) => {
    const data = await apiGet<{ blocks: Array<{ id: string; ordinal: number; type: string; preview: string }>; updatedAt: string }>(`/api/chapters/${chapterId}/blocks`);
    setChapterBlocks((current) => ({ ...current, [chapterId]: { items: data.blocks, updatedAt: data.updatedAt } }));
    return data;
  }, []);

  const blockNodes = React.useMemo(() => {
    const list: GraphNode[] = [];
    for (const chapter of nodes) {
      if (chapter.kind !== "chapter" || !expanded.has(chapter.refId)) continue;
      const data = chapterBlocks[chapter.refId];
      if (!data) continue;
      data.items.forEach((block, index) => {
        list.push({
          ...chapter,
          id: `blk:${chapter.refId}:${block.id}`,
          kind: "block",
          title: block.preview || "空段落",
          body: block.text ?? "",
          parentId: chapter.id,
          refKind: "block",
          refId: block.id,
          chapterId: chapter.refId,
          x: chapter.x + 260 + (dragOffset[`blk:${chapter.refId}:${block.id}`]?.dx ?? 0),
          y: chapter.y + index * 86 + (dragOffset[`blk:${chapter.refId}:${block.id}`]?.dy ?? 0),
          orderIndex: index,
          color: "",
          tags: [],
        });
      });
    }
    return list;
  }, [nodes, expanded, chapterBlocks, dragOffset]);

  const allNodes = React.useMemo(() => [...nodes, ...blockNodes], [nodes, blockNodes]);

  /** 结构默认连线：卷 → 章 → 段落按现有顺序串起来；用户已连过的同一对不重复画。 */
  const autoEdges = React.useMemo(() => {
    const existing = new Set(edges.map((edge) => `${edge.from}→${edge.to}`));
    const list: Array<{ from: string; to: string; key: string }> = [];
    const push = (from: string, to: string) => {
      const pair = `${from}→${to}`;
      if (existing.has(pair)) return;
      list.push({ from, to, key: `auto:${pair}` });
    };
    for (const volume of nodes) {
      if (volume.kind !== "volume") continue;
      const chapters = nodes
        .filter((node) => node.kind === "chapter" && node.parentId === volume.id)
        .sort((a, b) => a.orderIndex - b.orderIndex);
      let previous = volume.id;
      for (const chapter of chapters) {
        push(previous, chapter.id);
        previous = chapter.id;
      }
    }
    for (const chapter of nodes) {
      if (chapter.kind !== "chapter") continue;
      let previous = chapter.id;
      for (const block of blockNodes.filter((node) => node.chapterId === chapter.refId)) {
        push(previous, block.id);
        previous = block.id;
      }
    }
    return list;
  }, [nodes, blockNodes, edges]);
  const nodeById = React.useMemo(() => new Map(allNodes.map((node) => [node.id, node])), [allNodes]);
  const groupOf = React.useMemo(() => new Map(nodes.filter((node) => node.kind === "group").map((node) => [node.id, node])), [nodes]);

  const toWorld = React.useCallback(
    (clientX: number, clientY: number): { x: number; y: number } => {
      const rect = viewportRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      return { x: (clientX - rect.left - view.x) / view.k, y: (clientY - rect.top - view.y) / view.k };
    },
    [view],
  );

  const patchNode = React.useCallback(async (id: string, patch: Record<string, unknown>) => {
    await apiPatch(`/api/nodes/${id}`, patch);
  }, []);

  const onWheel = React.useCallback((event: WheelEvent) => {
    event.preventDefault();
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return;
    setView((current) => {
      const factor = Math.exp(-event.deltaY * 0.0015);
      const nextK = Math.min(2.2, Math.max(0.25, current.k * factor));
      const px = event.clientX - rect.left;
      const py = event.clientY - rect.top;
      const worldX = (px - current.x) / current.k;
      const worldY = (py - current.y) / current.k;
      return { k: nextK, x: px - worldX * nextK, y: py - worldY * nextK };
    });
  }, []);

  React.useEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [onWheel]);

  const fit = React.useCallback(() => {
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect || allNodes.length === 0) return;
    const minX = Math.min(...allNodes.map((node) => node.x));
    const minY = Math.min(...allNodes.map((node) => node.y));
    const maxX = Math.max(...allNodes.map((node) => node.x + NODE_W));
    const maxY = Math.max(...allNodes.map((node) => node.y + NODE_H));
    const k = Math.min(1.2, Math.max(0.3, Math.min((rect.width - 80) / Math.max(1, maxX - minX), (rect.height - 80) / Math.max(1, maxY - minY))));
    setView({ k, x: (rect.width - (maxX - minX) * k) / 2 - minX * k, y: (rect.height - (maxY - minY) * k) / 2 - minY * k });
  }, [allNodes]);

  React.useEffect(() => {
    if (allNodes.length > 0 && view.x === 80 && view.y === 60 && view.k === 1) fit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allNodes.length]);

  const startPan = (event: React.PointerEvent) => {
    if (event.button !== 0 && event.button !== 1) return;
    if (event.button === 0 && !event.altKey && !event.shiftKey) {
      const point = toWorld(event.clientX, event.clientY);
      setMarquee({ x0: point.x, y0: point.y, x1: point.x, y1: point.y });
      setSelected(new Set());
      setSelectedEdge(null);
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
      dragRef.current = { mode: "pan", startX: event.clientX, startY: event.clientY, viewX: view.x, viewY: view.y };
      return;
    }
    dragRef.current = { mode: "pan", startX: event.clientX, startY: event.clientY, viewX: view.x, viewY: view.y };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  };

  const startNodeDrag = (event: React.PointerEvent, node: GraphNode) => {
    event.stopPropagation();
    if (event.button !== 0) return;
    setSelected((current) => {
      const next = event.shiftKey ? new Set(current) : new Set<string>();
      next.add(node.id);
      return next;
    });
    const origin = new Map<string, { x: number; y: number }>();
    const ids = selected.has(node.id) && !event.shiftKey ? selected : new Set([node.id]);
    for (const id of ids) {
      const target = nodeById.get(id);
      if (target) origin.set(id, { x: target.x, y: target.y });
    }
    dragRef.current = { mode: "node", id: node.id, startX: event.clientX, startY: event.clientY, origin };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: React.PointerEvent) => {
    if (connect) {
      const point = toWorld(event.clientX, event.clientY);
      setConnect({ ...connect, x: point.x, y: point.y });
      return;
    }
    const drag = dragRef.current;
    if (marquee) {
      const point = toWorld(event.clientX, event.clientY);
      setMarquee({ ...marquee, x1: point.x, y1: point.y });
      return;
    }
    if (!drag) return;
    if (drag.mode === "pan") {
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      setView((current) => ({ ...current, x: drag.viewX + dx, y: drag.viewY + dy }));
      return;
    }
    const dx = (event.clientX - drag.startX) / view.k;
    const dy = (event.clientY - drag.startY) / view.k;
    const blockIds = [...drag.origin.keys()].filter((id) => nodeById.get(id)?.kind === "block");
    if (blockIds.length > 0) setDragOffset(Object.fromEntries(blockIds.map((id) => [id, { dx, dy }])));
    setNodes((current) =>
      current.map((node) => {
        const start = drag.origin.get(node.id);
        return start ? { ...node, x: start.x + dx, y: start.y + dy } : node;
      }),
    );
  };

  const endInteraction = async () => {
    if (marquee) {
      const left = Math.min(marquee.x0, marquee.x1);
      const right = Math.max(marquee.x0, marquee.x1);
      const top = Math.min(marquee.y0, marquee.y1);
      const bottom = Math.max(marquee.y0, marquee.y1);
      const inside = allNodes.filter((node) => node.kind !== "block" && node.x + NODE_W >= left && node.x <= right && node.y + NODE_H >= top && node.y <= bottom);
      if (inside.length > 0) setSelected(new Set(inside.map((node) => node.id)));
      setMarquee(null);
    }
    const drag = dragRef.current;
    dragRef.current = null;
    if (drag?.mode === "node") {
      const dirty = allNodes.filter((node) => drag.origin.has(node.id));
      const movable = dirty.filter((node) => !isStructure(node) && node.kind !== "block");
      const movedChapters = dirty.filter((node) => node.kind === "chapter");
      const movedBlocks = dirty.filter((node) => node.kind === "block");
      try {
        if (movable.length > 0) {
          await Promise.all(movable.map((node) => patchNode(node.id, { x: Math.round(node.x), y: Math.round(node.y) })));
        }
        // 章节点拖到另一章/卷上：改它在目录里的位置，而不是画布坐标。
        for (const chapter of movedChapters) {
          const cx = chapter.x + NODE_W / 2;
          const cy = chapter.y + NODE_H / 2;
          const target = nodes.find((other) => other.id !== chapter.id && !drag.origin.has(other.id) && cx >= other.x && cx <= other.x + NODE_W && cy >= other.y && cy <= other.y + NODE_H);
          if (!target) continue;
          if (target.kind === "volume") {
            await apiPost(`/api/chapters/${chapter.refId}/move`, { volumeId: target.refId });
          } else if (target.kind === "chapter") {
            const parent = target.parentId ? nodeById.get(target.parentId) : null;
            await apiPost(`/api/chapters/${chapter.refId}/move`, { volumeId: parent?.refId ?? null, orderIndex: target.orderIndex });
          }
        }
        // 段落节点拖到同章另一段上：改正文段落顺序，正文与投影一起更新。
        for (const block of movedBlocks) {
          const chapterId = block.chapterId;
          const data = chapterId ? chapterBlocks[chapterId] : undefined;
          if (!chapterId || !data || !block.refId) continue;
          const cx = block.x + NODE_W / 2;
          const cy = block.y + NODE_H / 2;
          const target = allNodes.find((other) => other.kind === "block" && other.chapterId === chapterId && other.id !== block.id && !drag.origin.has(other.id) && cx >= other.x && cx <= other.x + NODE_W && cy >= other.y && cy <= other.y + NODE_H);
          const ids = data.items.map((item) => item.id).filter((id) => id !== block.refId);
          const position = target ? ids.indexOf(target.refId) : ids.length;
          ids.splice(position < 0 ? ids.length : position, 0, block.refId);
          const currentOrder = data.items.map((item) => item.id).join();
          if (ids.join() !== currentOrder) {
            await apiPost(`/api/chapters/${chapterId}/blocks`, { order: ids, expectedUpdatedAt: data.updatedAt });
            await loadChapterBlocks(chapterId);
            notifyDataChanged("chapters");
          }
        }
        if (movedChapters.length > 0) notifyDataChanged("chapters");
      } catch (error) {
        toast({ title: tr("位置没有保存"), description: error instanceof Error ? error.message : undefined, tone: "error" });
      }
      setDragOffset({});
      await refresh();
      return;
    }
    if (connect) setConnect(null);
  };

  const connectTo = async (target: GraphNode) => {
    if (!connect || connect.from === target.id) {
      setConnect(null);
      return;
    }
    try {
      const source = nodes.find((node) => node.id === connect.from);
      let from = connect.from;
      let to = target.id;
      // 章节与素材之间的顺序线统一成「素材 → 章」，画布和写作页都按这个方向回溯。
      if (connect.kind === "order" && source?.kind === "chapter" && target.kind !== "chapter") {
        from = target.id;
        to = source.id;
      }
      await apiPost("/api/nodes/edges", { novelId, from, to, kind: connect.kind });
      await refresh();
    } catch (error) {
      toast({ title: connect.kind === "order" ? tr("顺序线没有连上") : tr("关联线没有连上"), description: error instanceof Error ? error.message : undefined, tone: "error" });
    } finally {
      setConnect(null);
    }
  };

  const addNode = async (at?: { x: number; y: number }) => {
    if (!novelId) return;
    setBusy(true);
    try {
      const rect = viewportRef.current?.getBoundingClientRect();
      const center = rect ? toWorld(rect.left + rect.width / 2, rect.top + rect.height / 2 + Math.random() * 40 - 20) : { x: 0, y: 0 };
      const result = await apiPost<{ material: { id: string }; node: GraphNode }>(`/api/novels/${novelId}/materials`, {
        title: "未命名素材",
        x: Math.round(at?.x ?? center.x - NODE_W / 2),
        y: Math.round(at?.y ?? center.y),
      });
      await refresh();
      setSelected(new Set([result.node.id]));
      router.push(`/editor/${novelId}?materialId=${result.material.id}`);
    } finally {
      setBusy(false);
    }
  };

  const removeSelected = async () => {
    if (selected.size === 0 && !selectedEdge) return;
    setBusy(true);
    try {
      if (selectedEdge) await apiDelete(`/api/nodes/edges/${selectedEdge}`);
      // 卷/章是目录的镜像，删除要回到目录里做，画布只提供换位。
      for (const id of selected) {
        const node = nodeById.get(id);
        if (!node || isStructure(node) || node.kind === "block") continue;
        await apiDelete(`/api/nodes/${id}`);
      }
      setSelected(new Set());
      setSelectedEdge(null);
      await refresh();
      notifyDataChanged("graph");
    } finally {
      setBusy(false);
    }
  };

  const groupSelected = async () => {
    if (selected.size < 2) {
      toast({ title: tr("至少选中两个节点才能合并") });
      return;
    }
    setBusy(true);
    try {
      const picked = nodes.filter((node) => selected.has(node.id));
      const cx = picked.reduce((sum, node) => sum + node.x, 0) / picked.length;
      const cy = picked.reduce((sum, node) => sum + node.y, 0) / picked.length;
      const group = await apiPost<GraphNode>("/api/nodes", {
        novelId,
        kind: "group",
        title: tr("新分组"),
        x: Math.round(cx + 40),
        y: Math.round(cy + 40),
        color: "#5b8def",
      });
      for (const node of picked) await patchNode(node.id, { parentId: group.id });
      await refresh();
      setSelected(new Set([group.id]));
    } catch (error) {
      toast({ title: tr("合并失败"), description: error instanceof Error ? error.message : undefined, tone: "error" });
    } finally {
      setBusy(false);
    }
  };

  const ungroup = async () => {
    const group = nodes.find((node) => selected.has(node.id) && node.kind === "group");
    if (!group) return;
    setBusy(true);
    try {
      for (const child of nodes.filter((node) => node.parentId === group.id)) await patchNode(child.id, { parentId: null });
      await apiDelete(`/api/nodes/${group.id}`);
      setSelected(new Set());
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  /** 每章按顺序线串起来的素材链（从章往上回溯，再反转成写作顺序）。 */
  const chapterChains = React.useMemo(() => {
    const incoming = new Map<string, string>();
    for (const edge of edges) {
      if (edge.kind === "order") incoming.set(edge.to, edge.from);
    }
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const chains = new Map<string, GraphNode[]>();
    for (const chapter of nodes) {
      if (chapter.kind !== "chapter") continue;
      const chain: GraphNode[] = [];
      const seen = new Set<string>();
      let cursor = incoming.get(chapter.id);
      while (cursor && !seen.has(cursor)) {
        seen.add(cursor);
        const node = byId.get(cursor);
        if (!node) break;
        if (node.kind === "fragment" || node.kind === "note") chain.push(node);
        cursor = incoming.get(node.id);
      }
      chains.set(chapter.id, chain.reverse());
    }
    return chains;
  }, [nodes, edges]);

  const materialChapter = React.useMemo(() => {
    const map = new Map<string, GraphNode>();
    for (const chapter of nodes) {
      if (chapter.kind !== "chapter") continue;
      for (const material of chapterChains.get(chapter.id) ?? []) {
        if (!map.has(material.id)) map.set(material.id, chapter);
      }
    }
    return map;
  }, [nodes, chapterChains]);

  /** 自适应排列：卷 → 章 → 素材，素材严格按顺序线从左到右；未连接的节点排在最后。 */
  const arrange = async () => {
    const updates = new Map<string, { x: number; y: number }>();
    const volumes = nodes.filter((node) => node.kind === "volume").sort((a, b) => a.orderIndex - b.orderIndex);
    let cursorY = 80;
    const placeChapter = (chapter: GraphNode, y: number) => {
      updates.set(chapter.id, { x: 460, y });
      const chain = chapterChains.get(chapter.id) ?? [];
      chain.forEach((node, index) => {
        updates.set(node.id, { x: 820 + index * 300, y });
      });
      return Math.max(1, chain.length) * 170;
    };
    for (const volume of volumes) {
      updates.set(volume.id, { x: 80, y: cursorY });
      const chapters = nodes
        .filter((node) => node.kind === "chapter" && node.parentId === volume.id)
        .sort((a, b) => a.orderIndex - b.orderIndex);
      let chapterY = cursorY + 16;
      for (const chapter of chapters) {
        chapterY += placeChapter(chapter, chapterY) + 50;
      }
      cursorY = Math.max(cursorY + 170, chapterY + 20);
    }
    const looseChapters = nodes
      .filter((node) => node.kind === "chapter" && !volumes.some((volume) => volume.id === node.parentId))
      .sort((a, b) => a.orderIndex - b.orderIndex);
    for (const chapter of looseChapters) {
      cursorY += placeChapter(chapter, cursorY) + 50;
    }
    let looseX = 820;
    let looseY = cursorY + 40;
    let looseCount = 0;
    for (const node of nodes) {
      if (node.kind === "block" || updates.has(node.id)) continue;
      updates.set(node.id, { x: looseX, y: looseY });
      looseCount += 1;
      if (looseCount % 3 === 0) {
        looseX = 820;
        looseY += 170;
      } else {
        looseX += 300;
      }
    }
    const list = [...updates.entries()].map(([id, position]) => ({ id, ...position }));
    if (list.length === 0) return;
    setNodes((current) => current.map((node) => {
      const update = updates.get(node.id);
      return update ? { ...node, ...update } : node;
    }));
    try {
      await Promise.all(list.map((update) => patchNode(update.id, { x: update.x, y: update.y })));
      fit();
      toast({ title: tr("已按层级和连线顺序排列") });
    } catch {
      await refresh();
    }
  };

  type MenuTarget = { kind: "canvas" } | { kind: "node"; id: string } | { kind: "edge"; id: string };
  const [search, setSearch] = React.useState("");
  const [menu, setMenu] = React.useState<{ x: number; y: number; target: MenuTarget } | null>(null);
  const menuNode = menu?.target.kind === "node" ? nodeById.get(menu.target.id) ?? null : null;
  const isStructure = (node: GraphNode) => node.kind === "chapter" || node.kind === "volume";
  const selectedMaterials = React.useMemo(
    () => [...selected].map((id) => nodeById.get(id)).filter((node): node is GraphNode => Boolean(node) && (node!.kind === "note" || node!.kind === "fragment")),
    [selected, nodeById],
  );

  const [wizardOpen, setWizardOpen] = React.useState(false);
  const [arrangeOpen, setArrangeOpen] = React.useState(false);
  const [arranging, setArranging] = React.useState(false);
  const [arrangeStructure, setArrangeStructure] = React.useState(STORY_STRUCTURES[0].id);
  const [arrangeIds, setArrangeIds] = React.useState<string[]>([]);
  const [arrangeResult, setArrangeResult] = React.useState<{
    order: Array<{ id: string; title: string; beat: string; rationale: string }>;
    summary: string;
    structure: { id: string; zh: string; en: string };
  } | null>(null);
  const clipboardRef = React.useRef<Array<{ title: string; body: string; kind: string; color: string | null; tags: string[]; dx: number; dy: number }>>([]);

  const openMenu = (event: React.MouseEvent, target: MenuTarget) => {
    event.preventDefault();
    event.stopPropagation();
    if (target.kind === "node" && !selected.has(target.id)) {
      setSelected(new Set([target.id]));
      setSelectedEdge(null);
    }
    setMenu({ x: event.clientX, y: event.clientY, target });
  };

  const copySelection = () => {
    const picked = nodes.filter((node) => selected.has(node.id) && node.kind !== "group");
    if (picked.length === 0) return;
    const base = picked[0];
    clipboardRef.current = picked.map((node) => ({
      title: node.title, body: node.body, kind: node.kind, color: node.color, tags: node.tags,
      dx: node.x - base.x, dy: node.y - base.y,
    }));
    toast({ title: tr("已复制") });
    setMenu(null);
  };

  const pasteClipboard = async (at?: { x: number; y: number }) => {
    const items = clipboardRef.current;
    if (items.length === 0) return;
    const rect = viewportRef.current?.getBoundingClientRect();
    const point = at ?? (rect ? toWorld(rect.left + rect.width / 2, rect.top + rect.height / 2) : { x: 0, y: 0 });
    setBusy(true);
    try {
      const created: string[] = [];
      for (const item of items) {
        const node = await apiPost<GraphNode>("/api/nodes", {
          novelId,
          kind: item.kind === "fragment" || item.kind === "note" ? item.kind : "note",
          title: item.title,
          body: item.body,
          color: item.color,
          tags: item.tags,
          x: Math.round(point.x + item.dx + 28),
          y: Math.round(point.y + item.dy + 28),
        });
        created.push(node.id);
      }
      await refresh();
      setSelected(new Set(created));
      toast({ title: tr("已粘贴") });
    } catch (error) {
      toast({ title: tr("粘贴失败"), description: error instanceof Error ? error.message : undefined, tone: "error" });
    } finally {
      setBusy(false);
      setMenu(null);
    }
  };

  const wizardFragments = React.useMemo<Fragment[]>(() => {
    const pool = nodes.filter((node) => node.kind === "fragment" || node.kind === "note");
    const picked = selected.size > 0 ? pool.filter((node) => selected.has(node.id)) : pool;
    // 有顺序线就沿链走；没连线的按建立先后（nodes 本身按 created_at 升序）。
    const incoming = new Map<string, string>();
    const outgoing = new Map<string, string>();
    const ids = new Set(picked.map((node) => node.id));
    for (const edge of edges) {
      if (edge.kind !== "order" || !ids.has(edge.from) || !ids.has(edge.to)) continue;
      outgoing.set(edge.from, edge.to);
      incoming.set(edge.to, edge.from);
    }
    const ordered: GraphNode[] = [];
    const seen = new Set<string>();
    for (const node of picked) {
      if (incoming.has(node.id)) continue;
      let cursor: GraphNode | undefined = node;
      while (cursor && !seen.has(cursor.id)) {
        seen.add(cursor.id);
        ordered.push(cursor);
        const nextId = outgoing.get(cursor.id);
        cursor = nextId ? picked.find((item) => item.id === nextId) : undefined;
      }
    }
    for (const node of picked) if (!seen.has(node.id)) ordered.push(node);
    return ordered.map((node) => ({
      id: node.id, novelId, title: node.title, body: node.body, tags: node.tags,
      source: node.source || "canvas", status: node.status, usedChapterId: node.usedChapterId,
      createdAt: node.createdAt, updatedAt: node.updatedAt,
    }));
  }, [nodes, edges, novelId, selected]);

  /** 收束：把分组里的素材按顺序交给组装向导。 */
  const openGroupStory = (groupId: string) => {
    const collect = (parent: string, acc: GraphNode[]): GraphNode[] => {
      for (const node of nodes) {
        if (node.parentId !== parent) continue;
        if (node.kind === "group") collect(node.id, acc);
        else acc.push(node);
      }
      return acc;
    };
    const children = collect(groupId, []).sort((a, b) => a.orderIndex - b.orderIndex);
    if (children.length === 0) {
      toast({ title: tr("这一组还没有素材") });
      return;
    }
    setSelected(new Set(children.map((node) => node.id)));
    setWizardOpen(true);
    setMenu(null);
  };

  const openArrange = () => {
    const ids = selectedMaterials.map((node) => node.id);
    if (ids.length < 2) {
      toast({ title: tr("至少选两条素材再梳理"), tone: "error" });
      return;
    }
    setArrangeIds(ids);
    setArrangeResult(null);
    setArrangeOpen(true);
  };

  const runArrange = async () => {
    setArranging(true);
    try {
      const result = await apiPost<{
        order: Array<{ id: string; title: string; beat: string; rationale: string }>;
        summary: string;
        structure: { id: string; zh: string; en: string };
      }>("/api/ai/nodes/arrange", { novelId, nodeIds: arrangeIds, structureId: arrangeStructure });
      setArrangeResult(result);
    } catch (error) {
      toast({ title: error instanceof Error ? error.message : tr("AI 梳理失败"), tone: "error" });
    } finally {
      setArranging(false);
    }
  };

  /** 把选中的素材按建立先后串成一条线，接到某一章。 */
  const attachMaterials = async (chapter: GraphNode) => {
    const list = selectedMaterials.length > 0
      ? selectedMaterials
      : nodes.filter((node) => node.kind === "note" || node.kind === "fragment");
    if (list.length === 0) {
      toast({ title: tr("还没有素材可以接入"), tone: "error" });
      return;
    }
    const chain = [...list, chapter];
    for (let index = 0; index < chain.length - 1; index += 1) {
      await apiPost("/api/nodes/edges", {
        novelId,
        from: chain[index].id,
        to: chain[index + 1].id,
        kind: "order",
      }).catch(() => undefined);
    }
    await refresh();
    notifyDataChanged("graph");
    toast({ title: tr("素材已按顺序接入本章") });
  };

  const applyArrange = async () => {
    if (!arrangeResult) return;
    try {
      for (let index = 0; index < arrangeResult.order.length - 1; index += 1) {
        await apiPost("/api/nodes/edges", {
          novelId,
          from: arrangeResult.order[index].id,
          to: arrangeResult.order[index + 1].id,
          kind: "order",
        }).catch(() => undefined);
      }
      setArrangeOpen(false);
      await refresh();
      notifyDataChanged("graph");
      toast({ title: tr("连线已按顺序更新") });
    } catch (error) {
      toast({ title: error instanceof Error ? error.message : tr("应用失败"), tone: "error" });
    }
  };

  const openStory = () => {
    if (wizardFragments.length === 0) {
      toast({ title: tr("先选中作为素材的节点") });
      return;
    }
    setWizardOpen(true);
    setMenu(null);
  };

  /** 把正文段落拆成一个独立素材节点，挂在章右侧，source 记住出处。 */
  const extractBlock = async (block: GraphNode) => {
    const chapter = block.parentId ? nodeById.get(block.parentId) : null;
    try {
      await apiPost("/api/nodes", {
        novelId,
        kind: "note",
        title: block.title || tr("素材"),
        body: block.body,
        x: (chapter?.x ?? block.x) + 560,
        y: block.y,
        source: `chapter:${block.chapterId}#${block.refId}`,
        tags: [],
      });
      await refresh();
      toast({ title: tr("已拆成素材") });
    } catch (error) {
      toast({ title: tr("拆成素材失败"), description: error instanceof Error ? error.message : undefined, tone: "error" });
    }
    setMenu(null);
  };

  React.useEffect(() => {
    if (!writeNodeId) return;
    let cancelled = false;
    void apiGet<{ volumes: Array<{ id: string; title: string; chapters: Array<{ id: string; title: string }> }> }>(`/api/novels/${novelId}/tree?view=summary`)
      .then((tree) => {
        if (cancelled) return;
        const options = tree.volumes.flatMap((volume) => volume.chapters.map((chapter) => ({ value: chapter.id, label: `${volume.title || tr("未命名卷")} · ${chapter.title}` })));
        setChapterOptions(options);
        setWriteChapterId((current) => current && options.some((option) => option.value === current) ? current : options[0]?.value ?? "");
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [writeNodeId, novelId, tr]);

  const writeIntoChapter = async () => {
    const node = writeNodeId ? nodes.find((item) => item.id === writeNodeId) : null;
    if (!node || !writeChapterId) return;
    try {
      await apiPost(`/api/chapters/${writeChapterId}/blocks/append`, { text: node.body || node.title });
      setWriteNodeId(null);
      await refresh();
      notifyDataChanged("chapters");
      toast({ title: tr("已写入正文") });
    } catch (error) {
      toast({ title: tr("写入失败"), description: error instanceof Error ? error.message : undefined, tone: "error" });
    }
  };

  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenu(null);
        setConnect(null);
        return;
      }
      const target = event.target as HTMLElement | null;
      if (target && target.closest("input, textarea, [contenteditable='true']")) return;
      const mod = event.metaKey || event.ctrlKey;
      if (mod && event.key.toLowerCase() === "c") { event.preventDefault(); copySelection(); }
      else if (mod && event.key.toLowerCase() === "v") { event.preventDefault(); void pasteClipboard(); }
      else if (mod && event.key.toLowerCase() === "d") { event.preventDefault(); copySelection(); void pasteClipboard(); }
      else if (mod && event.key.toLowerCase() === "g") { event.preventDefault(); if (event.shiftKey) void ungroup(); else void groupSelected(); }
      else if (event.key === "Backspace" || event.key === "Delete") { event.preventDefault(); void removeSelected(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  React.useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [menu]);

  const editing = editingId ? nodeById.get(editingId) ?? null : null;
  const selectedGroup = nodes.find((node) => selected.has(node.id) && node.kind === "group") ?? null;

  const patchNodeBody = async (id: string, body: string) => {
    setNodes((current) => current.map((node) => (node.id === id ? { ...node, body } : node)));
    await patchNode(id, { body });
  };

  const continueMaterial = async () => {
    if (!editing || aiBusy) return;
    const tail = editing.body.trim();
    if (!tail) {
      toast({ title: tr("先写几句，再让 AI 接着写"), tone: "error" });
      return;
    }
    setAiBusy("continue");
    try {
      const result = await requestCompletion({ novelId, chapterId: null, tail: editing.body, maxChars: 240, style: "profile", customStyle: "" });
      if (!result.text) {
        toast({ title: tr("这次没有续写"), tone: "error" });
        return;
      }
      const next = `${editing.body.replace(/\s+$/, "")}\n\n${result.text}`;
      await patchNodeBody(editing.id, next);
    } catch (error) {
      toast({ title: tr("AI 续写失败"), description: error instanceof Error ? error.message : undefined, tone: "error" });
    } finally {
      setAiBusy(null);
    }
  };

  const polishMaterial = async () => {
    if (!editing || aiBusy) return;
    const source = editing.body.trim();
    if (!source) {
      toast({ title: tr("先写几句，再让 AI 润色"), tone: "error" });
      return;
    }
    const direction = aiInstruction.trim();
    setAiBusy("polish");
    let output = "";
    try {
      await streamAiTask({
        novelId,
        chapterId: null,
        feature: "polish",
        message: direction || "润色这段素材，保持原意和信息量，只改语言。",
        instruction: direction || undefined,
        selection: source,
      }, {
        onEvent: (event) => {
          if (event.type === "delta") output += event.text;
        },
      });
      if (!output.trim()) {
        toast({ title: tr("这次没有润色结果"), tone: "error" });
        return;
      }
      await patchNodeBody(editing.id, output.trim());
    } catch (error) {
      toast({ title: tr("AI 润色失败"), description: error instanceof Error ? error.message : undefined, tone: "error" });
    } finally {
      setAiBusy(null);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-paper text-ink">
      <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line/80 px-4 py-2.5">
        <Link href={`/editor/${novelId}`} className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-sm text-ink-3 transition-colors hover:bg-surface-2 hover:text-ink">
          <ArrowLeft className="size-4" />
          {tr("回到写作台")}
        </Link>
        <WorkflowTabs novelId={novelId} active="canvas" compact className="mr-2" />
        <div className="min-w-0">
          <div className="truncate text-sm font-medium">{tr("画布")}</div>
          <div className="truncate text-xs text-ink-4">{tr("素材、段落、章节都在这里；顺序线决定正文先后")}</div>
        </div>
        <div className="ml-auto flex items-center gap-1">
          <div className="relative mr-1 hidden @min-[900px]/canvas-header:block">
            <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-ink-4" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={tr("在画布上找…")}
              aria-label={tr("在画布上找素材")}
              className="h-7 w-40 rounded-lg border border-line bg-surface pl-7 pr-2 text-[12px] outline-none focus:border-accent"
            />
          </div>
          {busy ? <Spinner className="size-4 text-ink-4" /> : null}
          <Button size="sm" variant="secondary" onClick={() => void addNode()}>
            <Plus className="size-3.5" />
            {tr("新建素材")}
          </Button>
          <Tooltip label={tr("合并为分组 (⌘G)")}>
            <IconButton label={tr("合并为分组")} onClick={() => void groupSelected()} disabled={selected.size < 2}>
              <Combine className="size-4" />
            </IconButton>
          </Tooltip>
          <Tooltip label={tr("拆开分组")}>
            <IconButton label={tr("拆开分组")} onClick={() => void ungroup()} disabled={!selectedGroup}>
              <Ungroup className="size-4" />
            </IconButton>
          </Tooltip>
          <Tooltip label={tr("自动排列")}>
            <IconButton label={tr("自动排列")} onClick={() => void arrange()}>
              <Boxes className="size-4" />
            </IconButton>
          </Tooltip>
          <Tooltip label={tr("删除 (⌫)")}>
            <IconButton label={tr("删除")} onClick={() => void removeSelected()} disabled={selected.size === 0 && !selectedEdge} className="text-ink-3 hover:text-danger">
              <Trash2 className="size-4" />
            </IconButton>
          </Tooltip>
        </div>
      </header>

      <div
        ref={viewportRef}
        className="relative min-h-0 flex-1 overflow-hidden bg-surface-2/40"
        style={{ backgroundImage: "radial-gradient(circle at 1px 1px, rgba(120,120,120,0.18) 1px, transparent 0)", backgroundSize: "22px 22px" }}
        onPointerDown={startPan}
        onContextMenu={(event) => openMenu(event, { kind: "canvas" })}
        onPointerMove={onPointerMove}
        onPointerUp={() => void endInteraction()}
        onPointerLeave={() => void endInteraction()}
        onDoubleClick={(event) => {
          if (event.target !== event.currentTarget) return;
          const point = toWorld(event.clientX, event.clientY);
          void addNode(point);
        }}
      >
        {loading ? (
          <div className="absolute inset-0 grid place-items-center"><Spinner className="size-6 text-ink-4" /></div>
        ) : null}
        {!loading && nodes.length === 0 ? (
          <div className="absolute inset-0 grid place-items-center">
            <div className="max-w-sm space-y-2 text-center">
              <p className="text-sm font-medium text-ink-2">{tr("画布还是空的")}</p>
              <p className="text-xs leading-5 text-ink-3">{tr("双击空白处或点「新建素材」，先记下一条灵感；连线、分组、换序都在这里。")}</p>
              <Button size="sm" onClick={() => void addNode()}>
                <Sparkles className="size-3.5" />
                {tr("记第一条")}
              </Button>
            </div>
          </div>
        ) : null}

        <div className="absolute left-0 top-0" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`, transformOrigin: "0 0" }}>
          <svg className="pointer-events-none absolute left-0 top-0 overflow-visible" width={1} height={1}>
            <defs>
              <marker id="clio-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
                <path d="M0,0 L8,4 L0,8 z" fill="var(--color-ink-3)" />
              </marker>
            </defs>
            <g opacity={0.55}>
              {autoEdges.map(({ from, to, key }) => {
                const source = nodeById.get(from);
                const target = nodeById.get(to);
                if (!source || !target) return null;
                const x1 = source.x + NODE_W;
                const y1 = source.y + NODE_H / 2;
                const x2 = target.x;
                const y2 = target.y + NODE_H / 2;
                const dx = Math.max(40, Math.abs(x2 - x1) / 2);
                return <path key={key} d={`M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`} fill="none" stroke="var(--color-line)" strokeWidth={1.2} strokeDasharray="2 5" markerEnd="url(#clio-arrow)" />;
              })}
            </g>
            {edges.map((edge) => {
              const from = nodeById.get(edge.from);
              const to = nodeById.get(edge.to);
              if (!from || !to) return null;
              const x1 = from.x + NODE_W;
              const y1 = from.y + NODE_H / 2;
              const x2 = to.x;
              const y2 = to.y + NODE_H / 2;
              const dx = Math.max(40, Math.abs(x2 - x1) / 2);
              const path = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
              const active = selectedEdge === edge.id;
              return (
                <g key={edge.id}>
                  <path d={path} fill="none" stroke={active ? "var(--color-accent)" : "var(--color-line-strong)"} strokeWidth={active ? 2.4 : 1.6} strokeDasharray={edge.kind === "relation" ? "5 5" : undefined} markerEnd={edge.kind === "order" ? "url(#clio-arrow)" : undefined} />
                  <path d={path} fill="none" stroke="transparent" strokeWidth={16} className="pointer-events-auto cursor-pointer" onPointerDown={(event) => { event.stopPropagation(); setSelectedEdge(edge.id); setSelected(new Set()); }} onContextMenu={(event) => openMenu(event, { kind: "edge", id: edge.id })} />
                </g>
              );
            })}
            {connect ? (() => {
              const from = nodeById.get(connect.from);
              if (!from) return null;
              const x1 = connect.kind === "order" ? from.x + NODE_W : from.x + NODE_W / 2;
              const y1 = connect.kind === "order" ? from.y + NODE_H / 2 : from.y;
              const dx = Math.max(30, Math.abs(connect.x - x1) / 2);
              return <path d={`M ${x1} ${y1} C ${x1 + dx} ${y1}, ${connect.x - dx} ${connect.y}, ${connect.x} ${connect.y}`} fill="none" stroke="var(--color-accent)" strokeWidth={2} strokeDasharray="4 4" />;
            })() : null}
            {marquee ? <rect x={Math.min(marquee.x0, marquee.x1)} y={Math.min(marquee.y0, marquee.y1)} width={Math.abs(marquee.x1 - marquee.x0)} height={Math.abs(marquee.y1 - marquee.y0)} fill="var(--color-accent)" fillOpacity={0.08} stroke="var(--color-accent)" strokeDasharray="4 4" /> : null}
          </svg>

          {allNodes
            .filter((node) => !(node.parentId && nodeById.get(node.parentId)?.collapsed))
            .map((node) => {
              const active = selected.has(node.id);
              const isGroup = node.kind === "group";
              const isChapter = node.kind === "chapter";
              const isVolume = node.kind === "volume";
              const isBlock = node.kind === "block";
              const children = allNodes.filter((child) => child.parentId === node.id).length;
              const materialCount = isChapter ? (chapterChains.get(node.id)?.length ?? 0) : 0;
              const parentChapter = !isChapter && !isVolume && !isGroup && !isBlock ? materialChapter.get(node.id) : undefined;
              const kindLabel = isVolume
                ? tr(template.groupLabel)
                : isChapter
                  ? tr(template.unitLabel)
                  : isGroup
                    ? tr("分组")
                    : node.kind === "block"
                      ? tr("段落")
                      : tr("素材");
              return (
                <div
                  key={node.id}
                  className={cn(
                    "absolute select-none rounded-xl border bg-surface px-3 py-2.5 shadow-sm transition-shadow",
                    active ? "border-accent ring-2 ring-accent/30" : "border-line hover:border-line-strong",
                    isGroup && "border-dashed bg-surface-2/60",
                    isChapter && "border-accent/35",
                    isVolume && "border-line-strong bg-surface-2/50",
                    isBlock && "border-dashed bg-surface-2/40 px-2.5 py-2",
                    search.trim() && !`${node.title} ${node.body ?? ""} ${(node.tags ?? []).join(" ")}`.toLowerCase().includes(search.trim().toLowerCase()) && "opacity-25",
                  )}
                  style={{ left: node.x, top: node.y, width: NODE_W, minHeight: NODE_H, borderLeftWidth: node.color ? 4 : undefined, borderLeftColor: node.color || undefined }}
                  onPointerDown={(event) => startNodeDrag(event, node)}
                  onContextMenu={(event) => openMenu(event, { kind: "node", id: node.id })}
                  onPointerUp={(event) => { if (connect) { event.stopPropagation(); void connectTo(node); } }}
                  onDoubleClick={() => {
                    if (isChapter) router.push(`/editor/${novelId}?chapterId=${node.refId}`);
                    else if (isBlock) router.push(`/editor/${novelId}?chapterId=${node.chapterId}`);
                    else if (node.refKind === "material" && node.refId) router.push(`/editor/${novelId}?materialId=${node.refId}`);
                    else if (!isVolume) setEditingId(node.id);
                  }}
                >
                  <div className="flex items-center gap-1.5 text-[10.5px] text-ink-4">
                    {isVolume ? <Folder className="size-3" /> : isChapter ? <FileText className="size-3" /> : isGroup ? <Layers className="size-3" /> : <Boxes className="size-3" />}
                    <span className="truncate">{kindLabel}</span>
                    {isChapter && materialCount > 0 ? <span className="ml-auto">{tr("{count} 篇素材", { count: materialCount })}</span> : children > 0 && !isBlock ? <span className="ml-auto">{tr("{count} 个内容", { count: children })}</span> : null}
                    {isChapter ? (
                      <button
                        type="button"
                        aria-label={tr(expanded.has(node.refId) ? "收起段落" : "展开段落")}
                        className="ml-auto inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[10px] text-ink-3 hover:bg-surface-2 hover:text-ink"
                        onPointerDown={(event) => event.stopPropagation()}
                        onClick={async (event) => {
                          event.stopPropagation();
                          const chapterId = node.refId;
                          if (expanded.has(chapterId)) {
                            setExpanded((current) => {
                              const next = new Set(current);
                              next.delete(chapterId);
                              return next;
                            });
                            return;
                          }
                          try {
                            await loadChapterBlocks(chapterId);
                            setExpanded((current) => new Set(current).add(chapterId));
                          } catch (error) {
                            toast({ title: tr("段落加载失败"), description: error instanceof Error ? error.message : undefined, tone: "error" });
                          }
                        }}
                      >
                        {expanded.has(node.refId) ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
                        {chapterBlocks[node.refId] ? tr("{count} 段", { count: chapterBlocks[node.refId].items.length }) : tr("段落")}
                      </button>
                    ) : null}
                    {isBlock ? null : (
                    <button
                      type="button"
                      aria-label={tr("删除")}
                      className="ml-auto hidden rounded p-0.5 text-ink-4 hover:text-danger group-hover:block"
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={async (event) => {
                        event.stopPropagation();
                        await apiDelete(`/api/nodes/${node.id}`);
                        await refresh();
                      }}
                    >
                      <Trash2 className="size-3" />
                    </button>
                    )}
                  </div>
                  <div className="mt-1 truncate text-[13px] font-medium text-ink">{node.title || tr("未命名")}</div>
                  {parentChapter ? <div className="mt-0.5 truncate text-[10.5px] text-ink-4">{tr("所属章节：{title}", { title: parentChapter.title || tr("未命名章节") })}</div> : null}
                  {node.body ? <div className="mt-0.5 line-clamp-2 text-[11.5px] leading-4 text-ink-3">{node.body}</div> : null}
                  <div className="mt-1.5 flex items-center gap-1">
                    {node.tags.slice(0, 3).map((tag) => (
                      <span key={tag} className="rounded bg-surface-2 px-1.5 py-0.5 text-[10px] text-ink-3">{tag}</span>
                    ))}
                    {isGroup ? (
                      <button
                        type="button"
                        className="ml-auto rounded px-1.5 py-0.5 text-[10px] text-ink-3 hover:bg-surface-2 hover:text-ink"
                        onPointerDown={(event) => event.stopPropagation()}
                        onClick={async (event) => {
                          event.stopPropagation();
                          await patchNode(node.id, { collapsed: !node.collapsed });
                          await refresh();
                        }}
                      >
                        {tr(node.collapsed ? "展开" : "折叠")}
                      </button>
                    ) : null}
                  </div>

                  {isBlock ? null : <span
                    role="button"
                    tabIndex={-1}
                    aria-label={tr("连顺序线")}
                    className="absolute -right-1.5 top-1/2 size-3 -translate-y-1/2 cursor-crosshair rounded-full border-2 border-surface bg-ink-4 hover:bg-accent"
                    onPointerDown={(event) => {
                      event.stopPropagation();
                      const point = toWorld(event.clientX, event.clientY);
                      setConnect({ from: node.id, kind: "order", x: point.x, y: point.y });
                    }}
                  />}
                  {isBlock ? null : <span
                    role="button"
                    tabIndex={-1}
                    aria-label={tr("连关联线")}
                    className="absolute left-1/2 -top-1.5 size-3 -translate-x-1/2 cursor-crosshair rounded-full border-2 border-surface bg-ink-4 hover:bg-accent"
                    onPointerDown={(event) => {
                      event.stopPropagation();
                      const point = toWorld(event.clientX, event.clientY);
                      setConnect({ from: node.id, kind: "relation", x: point.x, y: point.y });
                    }}
                  />}
                </div>
              );
            })}
        </div>

        <div className="absolute bottom-3 left-3 flex items-center gap-1 rounded-lg border border-line bg-surface/95 px-1.5 py-1 shadow-sm">
          <IconButton label={tr("缩小")} onClick={() => setView((current) => ({ ...current, k: Math.max(0.25, current.k - 0.1) }))}>
            <Minus className="size-3.5" />
          </IconButton>
          <span className="w-10 text-center text-[11px] tabular-nums text-ink-3">{Math.round(view.k * 100)}%</span>
          <IconButton label={tr("放大")} onClick={() => setView((current) => ({ ...current, k: Math.min(2.2, current.k + 0.1) }))}>
            <Plus className="size-3.5" />
          </IconButton>
          <span className="mx-1 h-4 w-px bg-line" />
          <IconButton label={tr("适应视图")} onClick={fit}>
            <Maximize2 className="size-3.5" />
          </IconButton>
        </div>
        <div className="absolute bottom-3 right-3 rounded-lg border border-line bg-surface/95 px-2 py-1 text-[11px] text-ink-4">
          {tr("拖空白框选 · 滚轮缩放 · 右侧圆点连顺序 · 顶部圆点连关联 · 双击编辑")}
        </div>
      </div>

      <Dialog
        open={Boolean(editing)}
        onClose={() => setEditingId(null)}
        title={tr("节点")}
        description={tr("素材写清楚，之后才好让 AI 接。")}
        width={620}
        footer={
          <>
            <Button
              variant="ghost"
              className="text-danger"
              onClick={async () => {
                if (!editing) return;
                await apiDelete(`/api/nodes/${editing.id}`);
                setEditingId(null);
                setSelected(new Set());
                await refresh();
              }}
            >
              <Trash2 className="size-4" />
              {tr("删除节点")}
            </Button>
            <Button onClick={() => setEditingId(null)}>{tr("完成")}</Button>
          </>
        }
      >
        {editing ? (
          <div className="space-y-3">
            <Input
              label={tr("标题")}
              value={editing.title}
              maxLength={80}
              onChange={(event) => {
                const title = event.target.value;
                setNodes((current) => current.map((node) => (node.id === editing.id ? { ...node, title } : node)));
              }}
              onBlur={() => void patchNode(editing.id, { title: editing.title })}
            />
            <Textarea
              label={tr("内容")}
              value={editing.body}
              className="min-h-40"
              placeholder={tr("一个场景、一句对白、一个设定……")}
              onChange={(event) => {
                const body = event.target.value;
                setNodes((current) => current.map((node) => (node.id === editing.id ? { ...node, body } : node)));
              }}
              onBlur={() => void patchNode(editing.id, { body: editing.body })}
            />
            <div className="rounded-md border border-dashed border-line bg-surface-2/30 p-2.5">
              <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-ink-2">
                <Sparkles className="size-3.5 text-accent" aria-hidden />
                {tr("AI 辅助")}
                <span className="font-normal text-[11px] text-ink-4">{tr("续写或润色这条素材，结果直接写回素材")}</span>
              </div>
              <Input
                className="mt-2"
                value={aiInstruction}
                onChange={(event) => setAiInstruction(event.target.value)}
                placeholder={tr("润色方向（可选），例如：更克制，少形容词，多写动作")}
              />
              <div className="mt-2 flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" loading={aiBusy === "continue"} disabled={Boolean(aiBusy) || !editing.body.trim()} onClick={() => void continueMaterial()}>
                  {tr("AI 续写")}
                </Button>
                <Button size="sm" variant="secondary" loading={aiBusy === "polish"} disabled={Boolean(aiBusy) || !editing.body.trim()} onClick={() => void polishMaterial()}>
                  {tr("AI 润色")}
                </Button>
              </div>
            </div>
            <div className="space-y-1.5">
              <p className="text-[12.5px] font-medium text-ink-2">{tr("颜色")}</p>
              <div className="flex items-center gap-2">
                {COLORS.map((color) => (
                  <button
                    key={color || "none"}
                    type="button"
                    aria-label={color || tr("无颜色")}
                    className={cn("size-6 rounded-full border", editing.color === color ? "ring-2 ring-accent ring-offset-2 ring-offset-surface" : "border-line")}
                    style={{ background: color || "var(--color-surface-2)" }}
                    onClick={async () => {
                      setNodes((current) => current.map((node) => (node.id === editing.id ? { ...node, color } : node)));
                      await patchNode(editing.id, { color });
                    }}
                  />
                ))}
              </div>
            </div>
          </div>
        ) : null}
      </Dialog>

      {menu ? (
        <div
          role="menu"
          className="fixed z-50 min-w-44 rounded-lg border border-line bg-surface p-1 shadow-xl"
          style={{ left: Math.min(menu.x, window.innerWidth - 200), top: Math.min(menu.y, window.innerHeight - 260) }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          {menu.target.kind === "node" && menuNode && isStructure(menuNode) ? (
            <>
              {menuNode.kind === "chapter" ? (
                <MenuItem
                  icon={<FileText className="size-3.5" />}
                  label={tr("打开写作台")}
                  onClick={() => { setMenu(null); router.push(`/editor/${novelId}?chapterId=${menuNode.refId}`); }}
                />
              ) : null}
              {menuNode.kind === "chapter" && selectedMaterials.length > 0 ? (
                <MenuItem
                  icon={<GitMerge className="size-3.5" />}
                  label={tr("把选中素材按顺序接入本章")}
                  onClick={() => { setMenu(null); void attachMaterials(menuNode); }}
                />
              ) : null}
              <MenuItem
                icon={<Link2 className="size-3.5" />}
                label={tr("从这里连顺序线")}
                onClick={() => { setConnect({ from: menuNode.id, kind: "order", x: 0, y: 0 }); setMenu(null); }}
              />
              <p className="px-2.5 py-1.5 text-[10.5px] leading-4 text-ink-4">
                {tr("{unit}的顺序由目录决定：拖到另一{unit}上换位，拖到{group}上移到{group}末。", {
                  unit: tr(template.unitLabel),
                  group: tr(template.groupLabel),
                })}
              </p>
            </>
          ) : null}
          {menu.target.kind === "node" && menuNode && menuNode.kind === "block" ? (
            <>
              <MenuItem
                icon={<FileText className="size-3.5" />}
                label={tr("打开写作台")}
                onClick={() => { setMenu(null); router.push(`/editor/${novelId}?chapterId=${menuNode.chapterId}`); }}
              />
              <MenuItem
                icon={<Scissors className="size-3.5" />}
                label={tr("拆成素材")}
                onClick={() => void extractBlock(menuNode)}
              />
              <p className="px-2.5 py-1.5 text-[10.5px] leading-4 text-ink-4">{tr("拖动段落可调整正文顺序，改完正文这里会跟着变。")}</p>
            </>
          ) : null}
          {menu.target.kind === "node" && menuNode && !isStructure(menuNode) && menuNode.kind !== "block" ? (
            <>
              <MenuItem
                icon={<PencilLine className="size-3.5" />}
                label={tr("编辑")}
                onClick={() => { setEditingId(menu.target.kind === "node" ? menu.target.id : null); setMenu(null); }}
              />
              <MenuItem icon={<Copy className="size-3.5" />} label={tr("复制")} hint="⌘C" onClick={copySelection} />
              <MenuItem icon={<ClipboardPaste className="size-3.5" />} label={tr("粘贴")} hint="⌘V" onClick={() => void pasteClipboard()} />
              <MenuItem
                icon={<Link2 className="size-3.5" />}
                label={tr("从这里连顺序线")}
                onClick={() => { setConnect({ from: menu.target.kind === "node" ? menu.target.id : "", kind: "order", x: 0, y: 0 }); setMenu(null); }}
              />
              <MenuItem
                icon={<FilePlus2 className="size-3.5" />}
                label={tr("写入正文…")}
                onClick={() => { setWriteNodeId(menu.target.kind === "node" ? menu.target.id : null); setWriteChapterId(""); setMenu(null); }}
              />
              <MenuItem
                icon={<Sparkles className="size-3.5" />}
                label={tr("用选中的节点生成故事")}
                onClick={openStory}
              />
              {menuNode.kind === "group" ? (
                <MenuItem
                  icon={<GitMerge className="size-3.5" />}
                  label={tr("用这一组收束成故事")}
                  onClick={() => openGroupStory(menuNode.id)}
                />
              ) : null}
              <div className="my-1 h-px bg-line" />
              <MenuItem
                icon={<Trash2 className="size-3.5" />}
                label={tr("删除")}
                hint="⌫"
                tone="danger"
                onClick={() => { void removeSelected(); setMenu(null); }}
              />
            </>
          ) : null}
          {menu.target.kind === "edge" ? (
            <MenuItem
              icon={<Trash2 className="size-3.5" />}
              label={tr("删除连线")}
              tone="danger"
              onClick={async () => { if (menu.target.kind === "edge") await apiDelete(`/api/nodes/edges/${menu.target.id}`); setMenu(null); await refresh(); }}
            />
          ) : null}
          {menu.target.kind === "canvas" ? (
            <>
              <MenuItem icon={<Plus className="size-3.5" />} label={tr("新建素材")} onClick={() => { setMenu(null); void addNode(); }} />
              <MenuItem icon={<ClipboardPaste className="size-3.5" />} label={tr("粘贴")} hint="⌘V" onClick={() => void pasteClipboard()} />
              <MenuItem icon={<Sparkles className="size-3.5" />} label={tr("用全部素材生成故事")} onClick={openStory} />
              {selectedMaterials.length >= 2 ? (
                <MenuItem icon={<Sparkles className="size-3.5" />} label={tr("AI 梳理连线…")} onClick={() => { setMenu(null); openArrange(); }} />
              ) : null}
              <div className="my-1 h-px bg-line" />
              <MenuItem icon={<Boxes className="size-3.5" />} label={tr("自动排列")} onClick={() => { setMenu(null); void arrange(); }} />
              <MenuItem icon={<Maximize2 className="size-3.5" />} label={tr("适应视图")} onClick={() => { setMenu(null); fit(); }} />
            </>
          ) : null}
        </div>
      ) : null}

      <Dialog
        open={arrangeOpen}
        onClose={() => setArrangeOpen(false)}
        title={tr("AI 梳理连线")}
        description={tr("让 AI 按故事结构给这些素材排一条因果线；确认后写入顺序连线。")}
        width={640}
        footer={
          <>
            <Button variant="ghost" onClick={() => setArrangeOpen(false)}>{tr("取消")}</Button>
            {arrangeResult ? <Button onClick={() => void applyArrange()}>{tr("应用顺序连线")}</Button> : null}
            <Button onClick={() => void runArrange()} disabled={arranging}>{arranging ? <Spinner /> : tr("开始梳理")}</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Select
            label={tr("按哪套结构")}
            value={arrangeStructure}
            onChange={(event) => setArrangeStructure(event.target.value)}
            options={STORY_STRUCTURES.map((item) => ({ value: item.id, label: locale === "en" ? item.en : item.zh }))}
          />
          {arranging ? (
            <div className="flex items-center gap-2 text-[12.5px] text-ink-3"><Spinner />{tr("正在读素材、排因果…")}</div>
          ) : null}
          {arrangeResult ? (
            <div className="space-y-2">
              {arrangeResult.summary ? <p className="text-[12.5px] leading-5 text-ink-2">{arrangeResult.summary}</p> : null}
              <ol className="max-h-[46vh] space-y-2 overflow-auto pr-1">
                {arrangeResult.order.map((item, index) => (
                  <li key={item.id} className="rounded-lg border border-line bg-surface-2/60 px-3 py-2">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="text-[13px] font-medium text-ink">{index + 1}. {item.title}</span>
                      {item.beat ? (
                        <span className="shrink-0 rounded bg-accent-soft px-1.5 py-0.5 text-[10.5px] text-accent">{item.beat}</span>
                      ) : null}
                    </div>
                    {item.rationale ? <p className="mt-1 text-[11.5px] leading-5 text-ink-3">{item.rationale}</p> : null}
                  </li>
                ))}
              </ol>
            </div>
          ) : null}
        </div>
      </Dialog>

      <AssemblyWizard
        open={wizardOpen}
        onClose={() => setWizardOpen(false)}
        novelId={novelId}
        fragments={wizardFragments}
        onApplied={() => { setWizardOpen(false); void refresh(); notifyDataChanged("graph"); }}
      />

      <Dialog
        open={Boolean(writeNodeId)}
        onClose={() => setWriteNodeId(null)}
        title={tr("写入正文")}
        description={tr("选一章，把这段素材追加到章末。不会覆盖已有文字。")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setWriteNodeId(null)}>{tr("取消")}</Button>
            <Button onClick={() => void writeIntoChapter()} disabled={!writeChapterId}>{tr("写入")}</Button>
          </>
        }
      >
        <div className="space-y-3">
          {chapterOptions.length === 0 ? (
            <p className="text-[12.5px] text-ink-3">{tr("这本书还没有章节，先去写作台建一章。")}</p>
          ) : (
            <Select
              label={tr("写入哪一章")}
              value={writeChapterId}
              onChange={(event) => setWriteChapterId(event.target.value)}
              options={chapterOptions}
            />
          )}
          <p className="rounded-lg border border-line bg-surface-2/50 p-3 text-[12.5px] leading-6 text-ink-2 whitespace-pre-wrap">
            {writeNodeId ? (nodes.find((node) => node.id === writeNodeId)?.body || nodes.find((node) => node.id === writeNodeId)?.title || "") : ""}
          </p>
        </div>
      </Dialog>
    </div>
  );
}

function MenuItem({
  icon,
  label,
  hint,
  tone,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  hint?: string;
  tone?: "danger";
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      className={cn(
        "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12.5px] transition-colors",
        tone === "danger" ? "text-danger hover:bg-danger/10" : "text-ink-2 hover:bg-surface-2 hover:text-ink",
      )}
      onClick={onClick}
    >
      {icon}
      <span className="flex-1">{label}</span>
      {hint ? <span className="text-[10.5px] text-ink-4">{hint}</span> : null}
    </button>
  );
}
