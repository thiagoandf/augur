import type { Comment, CommentNode, HnItem } from "./types.ts";

const API = "https://hacker-news.firebaseio.com/v0";

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${API}/${path}`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`HN API ${path} returned ${res.status}`);
  return (await res.json()) as T;
}

export function fetchTopStoryIds(): Promise<number[]> {
  return getJson<number[]>("topstories.json");
}

export function fetchItem(id: number): Promise<HnItem | null> {
  return getJson<HnItem | null>(`item/${id}.json`);
}

export function hnItemUrl(id: number): string {
  return `https://news.ycombinator.com/item?id=${id}`;
}

function isVisible(item: HnItem | null): item is HnItem {
  return item !== null && !item.deleted && !item.dead && Boolean(item.text);
}

// HN returns `kids` in the same ranked order as the site, so the first
// visible ones are the top comments.
export async function fetchTopComments(story: HnItem, count: number): Promise<Comment[]> {
  const candidates = (story.kids ?? []).slice(0, count * 2);
  const items = await Promise.all(candidates.map((id) => fetchItem(id).catch(() => null)));
  return items
    .filter(isVisible)
    .slice(0, count)
    .map((item) => ({
      id: item.id,
      by: item.by ?? "unknown",
      time: item.time ?? 0,
      html: item.text ?? "",
      replies: item.kids?.length ?? 0,
    }));
}

export interface TreeLimits {
  topLevel: number;
  perReply: number;
  maxDepth: number;
  maxNodes: number;
}

export const DEFAULT_TREE_LIMITS: TreeLimits = { topLevel: 5, perReply: 5, maxDepth: 6, maxNodes: 200 };

// Builds the top of the discussion: the first `topLevel` comments and, under
// each, the first `perReply` replies per level, in HN's ranked order. Each
// level is fetched in parallel; `maxNodes` caps the total HN requests.
export async function fetchCommentTree(
  story: HnItem,
  limits: TreeLimits = DEFAULT_TREE_LIMITS,
  getItem: (id: number) => Promise<HnItem | null> = fetchItem,
): Promise<CommentNode[]> {
  let budget = limits.maxNodes;

  async function level(ids: number[], take: number, depth: number): Promise<CommentNode[]> {
    const candidates = ids.slice(0, Math.min(take + 2, Math.max(0, budget)));
    budget -= candidates.length;
    const items = (await Promise.all(candidates.map((id) => getItem(id).catch(() => null))))
      .filter(isVisible)
      .slice(0, take);

    return Promise.all(
      items.map(async (item) => {
        const kids = item.kids ?? [];
        const children = depth < limits.maxDepth && budget > 0 ? await level(kids, limits.perReply, depth + 1) : [];
        return {
          id: item.id,
          by: item.by ?? "unknown",
          time: item.time ?? 0,
          html: item.text ?? "",
          children,
          moreReplies: Math.max(0, kids.length - children.length),
        };
      }),
    );
  }

  return level(story.kids ?? [], limits.topLevel, 1);
}
