import assert from "node:assert/strict";
import { test } from "node:test";
import type { ArticleContent } from "../src/article.ts";
import { refresh, type RefreshDeps } from "../src/refresh.ts";
import { ProviderAuthError, type SummaryInput } from "../src/summarize.ts";
import type { Comment, HnItem, Summary } from "../src/types.ts";

const items: Record<number, HnItem> = {
  1: { id: 1, type: "story", title: "Low score", url: "https://a.com/1", score: 10, by: "a", time: 1, descendants: 2 },
  2: { id: 2, type: "story", title: "High score", url: "https://b.com/2", score: 500, by: "b", time: 2, descendants: 9 },
  3: { id: 3, type: "story", title: "Ask HN: anything?", text: "<p>I am wondering about something long enough to be summarized directly from the post text.", score: 80, by: "c", time: 3 },
  4: { id: 4, type: "story", title: "Paywalled", url: "https://paywall.com/4", score: 80, by: "d", time: 4, kids: [40] },
};

function fakeSummary(input: SummaryInput): Summary {
  return { text: `summary of ${input.title}`, source: input.source, model: "fake", createdAt: new Date().toISOString() };
}

function deps(overrides: Partial<RefreshDeps> = {}): RefreshDeps & { calls: SummaryInput[] } {
  const calls: SummaryInput[] = [];
  return {
    calls,
    fetchTopStoryIds: async () => [1, 2, 3, 4],
    fetchItem: async (id) => items[id] ?? null,
    fetchTopComments: async (): Promise<Comment[]> => [{ id: 40, by: "e", time: 5, html: "This is about a paywalled study.", replies: 0 }],
    fetchArticle: async (url): Promise<ArticleContent | null> =>
      url.includes("paywall") ? null : { kind: "text", title: null, text: `article at ${url}` },
    summarize: async (input) => {
      calls.push(input);
      return fakeSummary(input);
    },
    summaries: new Map(),
    storyCount: 30,
    concurrency: 2,
    ...overrides,
  };
}

test("stories come back sorted by score, ties broken by HN rank", async () => {
  const snapshot = await refresh(deps());
  assert.deepEqual(snapshot.stories.map((s) => s.id), [2, 3, 4, 1]);
});

test("each story is summarized from the best available source", async () => {
  const d = deps();
  const snapshot = await refresh(d);
  const source = Object.fromEntries(snapshot.stories.map((s) => [s.id, s.summary?.source]));
  assert.deepEqual(source, { 1: "article", 2: "article", 3: "post", 4: "discussion" });
  assert.equal(snapshot.stories.find((s) => s.id === 3)?.url, "https://news.ycombinator.com/item?id=3");
});

test("cached summaries are reused instead of regenerated", async () => {
  const d = deps();
  d.summaries.set(2, { text: "cached", source: "article", model: "old", createdAt: new Date().toISOString() });
  const snapshot = await refresh(d);
  assert.equal(d.calls.length, 3);
  assert.equal(snapshot.stories.find((s) => s.id === 2)?.summary?.text, "cached");
});

test("an auth failure stops the run and caches nothing", async () => {
  let attempts = 0;
  const d = deps({
    concurrency: 1,
    summarize: async () => {
      attempts++;
      throw new ProviderAuthError("no key");
    },
  });
  const snapshot = await refresh(d);
  assert.equal(attempts, 1);
  assert.equal(d.summaries.size, 0);
  assert.equal(snapshot.stories.length, 4);
  assert.ok(snapshot.stories.every((s) => s.summary === null));
});

test("onUpdate sees summaries arrive one at a time", async () => {
  const seen: number[] = [];
  await refresh(deps({ concurrency: 1, onUpdate: (snap) => seen.push(snap.stories.filter((s) => s.summary).length) }));
  assert.deepEqual(seen, [0, 1, 2, 3, 4]);
});
