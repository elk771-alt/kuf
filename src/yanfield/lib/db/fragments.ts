import { createNode, deleteNode, getGraph, getNode, updateNode } from "./graph";

/** 碎片是画布节点的一种（kind = "fragment"），不再单独一张表。 */
export type FragmentStatus = "raw" | "used" | "archived";

export interface Fragment {
  id: string;
  novelId: string;
  title: string;
  body: string;
  tags: string[];
  source: string;
  status: FragmentStatus;
  usedChapterId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FragmentInput {
  title?: string;
  body: string;
  tags?: string[];
  source?: string;
}

function toFragment(node: ReturnType<typeof getNode>): Fragment {
  return {
    id: node!.id,
    novelId: node!.novelId,
    title: node!.title,
    body: node!.body,
    tags: node!.tags,
    source: node!.source || "manual",
    status: node!.status,
    usedChapterId: node!.chapterId,
    createdAt: node!.createdAt,
    updatedAt: node!.updatedAt,
  };
}

export function listFragments(novelId: string, status?: FragmentStatus): Fragment[] {
  return getGraph(novelId)
    .nodes.filter((node) => node.kind === "fragment" && (!status || node.status === status))
    .map((node) => toFragment(node))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

export function getFragment(id: string): Fragment | null {
  const node = getNode(id);
  return node && node.kind === "fragment" ? toFragment(node) : null;
}

export function listFragmentsByIds(ids: readonly string[]): Fragment[] {
  return ids
    .map((id) => getFragment(id))
    .filter((fragment): fragment is Fragment => Boolean(fragment));
}

export function createFragment(novelId: string, input: FragmentInput): Fragment {
  const node = createNode(novelId, {
    kind: "fragment",
    title: input.title || input.body.slice(0, 24),
    body: input.body,
    tags: input.tags,
    source: input.source ?? "manual",
    refKind: "fragment",
  });
  return toFragment(node);
}

export function updateFragment(
  id: string,
  patch: Partial<Pick<Fragment, "title" | "body" | "status" | "usedChapterId">> & { tags?: string[] },
): Fragment {
  const node = updateNode(id, {
    title: patch.title,
    body: patch.body,
    tags: patch.tags,
    status: patch.status,
    chapterId: patch.usedChapterId,
  });
  return toFragment(node);
}

export function deleteFragment(id: string): void {
  deleteNode(id);
}
