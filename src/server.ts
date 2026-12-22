import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { fetchArticle } from "./article.ts";
import { config } from "./config.ts";
import { DEFAULT_TREE_LIMITS, fetchCommentTree, fetchItem, fetchTopComments, fetchTopStoryIds } from "./hn.ts";
import { getGroqReportedLimits } from "./providers/groq.ts";
import { createProvider } from "./providers/index.ts";
import { refresh } from "./refresh.ts";
import { applyPatch, PROVIDERS, publicSettings, SettingsError, SettingsStore, type Provider } from "./settings.ts";
import { Store } from "./store.ts";
import { ProviderAuthError, toSummary } from "./summarize.ts";
import type { CommentNode, Snapshot } from "./types.ts";

const COMMENT_CACHE_MS = 5 * 60 * 1000;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

const log = (message: string) => console.log(`[${new Date().toISOString()}] ${message}`);
const store = new Store(config.dataDir);
const settingsStore = new SettingsStore(config.dataDir);
let settings = await settingsStore.load();
const summaries = await store.loadSummaries();
let snapshot: Snapshot = await store.loadSnapshot();
let refreshing: Promise<void> | null = null;
const commentCache = new Map<number, { at: number; comments: CommentNode[] }>();

function runRefresh(): Promise<void> {
  refreshing ??= (async () => {
    const provider = createProvider(settings);
    try {
      snapshot = await refresh({
        fetchTopStoryIds,
        fetchItem,
        fetchTopComments,
        fetchArticle: (url) => fetchArticle(url, { allowPdf: provider.supportsPdf }),
        summarize: async (input) => toSummary(input, await provider.summarize(input)),
        summaries,
        storyCount: config.storyCount,
        concurrency: config.summaryConcurrency,
        log,
        onUpdate: (next) => {
          snapshot = next;
        },
      });
      await store.saveSnapshot(snapshot);
      await store.saveSummaries(summaries, new Set(snapshot.stories.map((s) => s.id)));
    } catch (error) {
      log(`refresh failed: ${(error as Error).message}`);
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

const app = new Hono();

// The dashboard can change API keys, so only answer requests addressed to
// this machine (blocks DNS rebinding) and only accept JSON writes (blocks
// cross-site form posts, which can't set that content type).
app.use("/*", async (c, next) => {
  const host = (c.req.header("host") ?? "").replace(/:\d+$/, "");
  if (!LOCAL_HOSTS.has(host)) return c.text("Forbidden host", 403);
  if (c.req.method !== "GET" && c.req.method !== "HEAD" && !c.req.header("content-type")?.startsWith("application/json")) {
    return c.json({ error: "expected application/json" }, 415);
  }
  await next();
});

app.get("/api/stories", (c) => c.json({ ...snapshot, refreshing: refreshing !== null }));

app.get("/api/stories/:id/comments", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: "invalid story id" }, 400);

  const cached = commentCache.get(id);
  if (cached && Date.now() - cached.at < COMMENT_CACHE_MS) return c.json({ comments: cached.comments });

  const story = await fetchItem(id).catch(() => null);
  if (!story) return c.json({ error: "story not found" }, 404);
  const comments = await fetchCommentTree(story, { ...DEFAULT_TREE_LIMITS, topLevel: config.topCommentCount });
  commentCache.set(id, { at: Date.now(), comments });
  return c.json({ comments });
});

app.post("/api/refresh", (c) => {
  void runRefresh();
  return c.json({ started: true }, 202);
});

const settingsView = () => ({ ...publicSettings(settings), groqReportedLimits: getGroqReportedLimits() });

app.get("/api/settings", (c) => c.json(settingsView()));

app.put("/api/settings", async (c) => {
  try {
    settings = applyPatch(settings, await c.req.json());
  } catch (error) {
    if (error instanceof SettingsError || error instanceof SyntaxError) return c.json({ error: error.message }, 400);
    throw error;
  }
  await settingsStore.save(settings);
  log(`settings updated: provider ${settings.provider}, model ${settings[settings.provider].model}`);
  return c.json(settingsView());
});

// Accepts a key that hasn't been saved yet, so models can be listed before saving.
app.post("/api/settings/models", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { provider?: Provider; apiKey?: string };
  const provider = body.provider as Provider;
  if (!PROVIDERS.includes(provider)) return c.json({ error: "unknown provider" }, 400);
  try {
    const candidate = body.apiKey?.trim() ? applyPatch(settings, { [provider]: { apiKey: body.apiKey } }) : settings;
    return c.json({ models: await createProvider(candidate, provider).listModels() });
  } catch (error) {
    if (error instanceof SettingsError) return c.json({ error: error.message }, 400);
    const status = error instanceof ProviderAuthError ? 401 : 502;
    return c.json({ error: (error as Error).message }, status);
  }
});

app.post("/api/summaries/clear", async (c) => {
  summaries.clear();
  snapshot = { ...snapshot, stories: snapshot.stories.map((story) => ({ ...story, summary: null })) };
  await store.saveSummaries(summaries, new Set());
  await store.saveSnapshot(snapshot);
  log("cleared all cached summaries");
  void runRefresh();
  return c.json({ started: true }, 202);
});

app.get("/admin", serveStatic({ path: "./public/admin.html" }));
app.use("/*", serveStatic({ root: "./public" }));

serve({ fetch: app.fetch, port: config.port, hostname: "127.0.0.1" }, (info) => {
  log(`Augur running at http://localhost:${info.port} (dashboard at /admin, refresh every ${config.refreshMinutes} min)`);
  log(`summarizing with ${settings.provider} / ${settings[settings.provider].model}`);
});

void runRefresh();
setInterval(() => void runRefresh(), config.refreshMinutes * 60 * 1000);
