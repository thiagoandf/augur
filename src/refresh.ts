import { htmlFragmentToText, type ArticleContent } from "./article.ts";
import { hnItemUrl } from "./hn.ts";
import type { SummaryCache } from "./store.ts";
import { ProviderStopError, type Summarizer, type SummaryInput } from "./summarize.ts";
import type { Comment, HnItem, Snapshot, Story } from "./types.ts";

export interface RefreshDeps {
  fetchTopStoryIds: () => Promise<number[]>;
  fetchItem: (id: number) => Promise<HnItem | null>;
  fetchTopComments: (story: HnItem, count: number) => Promise<Comment[]>;
  fetchArticle: (url: string) => Promise<ArticleContent | null>;
  summarize: Summarizer;
  summaries: SummaryCache;
  storyCount: number;
  concurrency: number;
  log?: (message: string) => void;
  onUpdate?: (snapshot: Snapshot) => void;
}

const MAX_COMMENT_CHARS = 1_500;

async function mapLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  const workers = Array.from({ length: Math.min(limit, queue.length) }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await fn(item);
  });
  await Promise.all(workers);
}

export function domainOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

export function sortByScore(stories: Story[]): Story[] {
  return [...stories].sort((a, b) => b.score - a.score || a.hnRank - b.hnRank);
}

export async function buildSummaryInput(item: HnItem, deps: RefreshDeps): Promise<SummaryInput | null> {
  const title = item.title ?? "(untitled)";
  const url = item.url ?? hnItemUrl(item.id);

  if (item.url) {
    const article = await deps.fetchArticle(item.url).catch((error: unknown) => {
      deps.log?.(`article fetch failed for ${item.id} (${item.url}): ${(error as Error).message}`);
      return null;
    });
    if (article) return { title, url, source: "article", article };
  }

  if (item.text) {
    const postText = htmlFragmentToText(item.text);
    if (postText.length >= 80) return { title, url, source: "post", postText };
  }

  const comments = await deps.fetchTopComments(item, 8).catch(() => []);
  const discussion = comments.map((c) => htmlFragmentToText(c.html).slice(0, MAX_COMMENT_CHARS)).filter(Boolean);
  if (discussion.length === 0) return null;
  return { title, url, source: "discussion", discussion };
}

export function toStory(item: HnItem, hnRank: number, deps: Pick<RefreshDeps, "summaries">): Story {
  return {
    id: item.id,
    title: item.title ?? "(untitled)",
    url: item.url ?? hnItemUrl(item.id),
    hnUrl: hnItemUrl(item.id),
    domain: domainOf(item.url),
    by: item.by ?? "unknown",
    time: item.time ?? 0,
    score: item.score ?? 0,
    comments: item.descendants ?? 0,
    hnRank,
    summary: deps.summaries.get(item.id) ?? null,
  };
}

export async function refresh(deps: RefreshDeps): Promise<Snapshot> {
  const ids = (await deps.fetchTopStoryIds()).slice(0, deps.storyCount);
  const fetched = await Promise.all(ids.map((id) => deps.fetchItem(id).catch(() => null)));
  const items = fetched.filter((item): item is HnItem => item !== null && !item.deleted && !item.dead);

  const missing = items.filter((item) => !deps.summaries.has(item.id));
  let stopped = false;
  let created = 0;
  const snapshot = (): Snapshot => ({
    updatedAt: new Date().toISOString(),
    stories: sortByScore(items.map((item, index) => toStory(item, index + 1, deps))),
  });
  deps.onUpdate?.(snapshot());

  await mapLimit(missing, deps.concurrency, async (item) => {
    if (stopped) return;
    try {
      const input = await buildSummaryInput(item, deps);
      if (!input) return;
      deps.summaries.set(item.id, await deps.summarize(input));
      created++;
      deps.onUpdate?.(snapshot());
    } catch (error) {
      if (error instanceof ProviderStopError) {
        if (!stopped) deps.log?.(`Stopping summaries for this run: ${error.message}`);
        stopped = true;
      } else {
        deps.log?.(`summary failed for ${item.id}: ${(error as Error).message}`);
      }
    }
  });

  deps.log?.(`refreshed ${items.length} stories, ${created} new summaries, ${missing.length - created} still missing`);
  return snapshot();
}
