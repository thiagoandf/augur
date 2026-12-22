type SummarySource = "article" | "post" | "discussion";

interface Summary {
  text: string | null;
  source: SummarySource;
  model: string;
  unavailableReason?: string;
}

interface Story {
  id: number;
  title: string;
  url: string;
  hnUrl: string;
  domain: string | null;
  by: string;
  time: number;
  score: number;
  comments: number;
  summary: Summary | null;
}

interface StoriesResponse {
  updatedAt: string | null;
  refreshing: boolean;
  stories: Story[];
}

interface CommentNode {
  id: number;
  by: string;
  time: number;
  html: string;
  children: CommentNode[];
  moreReplies: number;
}

const SOURCE_LABEL: Record<SummarySource, string> = {
  article: "From the article",
  post: "From the post",
  discussion: "Inferred from the comments",
};

const COMMENT_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z"/></svg>';

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const list = $<HTMLOListElement>("#stories");
const status = $<HTMLParagraphElement>("#status");
const refreshButton = $<HTMLButtonElement>("#refresh");
const thread = $<HTMLElement>("#thread");
const threadTitle = $<HTMLHeadingElement>("#thread-title");
const threadMeta = $<HTMLParagraphElement>("#thread-meta");
const threadBody = $<HTMLDivElement>("#thread-body");
const threadClose = $<HTMLButtonElement>("#thread-close");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

let stories: Story[] = [];

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  children: (Node | string)[] = [],
): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function icon(svg: string): HTMLSpanElement {
  const span = el("span", { className: "icon" });
  span.innerHTML = svg;
  return span;
}

const external = (href: string, textContent: string, className = "") =>
  el("a", { href, textContent, className, target: "_blank", rel: "noopener noreferrer" });

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const hnItemUrl = (id: number) => `https://news.ycombinator.com/item?id=${id}`;

function timeAgo(unixSeconds: number): string {
  const minutes = Math.max(0, Math.round((Date.now() / 1000 - unixSeconds) / 60));
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

const ALLOWED_TAGS = new Set(["P", "I", "EM", "B", "STRONG", "A", "PRE", "CODE", "BR"]);

// HN comment text is HTML. Rebuild it from an allow-list instead of
// assigning innerHTML, so nothing but plain formatting and links survives.
function sanitizeCommentHtml(html: string): DocumentFragment {
  const parsed = new DOMParser().parseFromString(`<body><p>${html}</body>`, "text/html");
  const out = document.createDocumentFragment();
  const copy = (from: Node, to: Node) => {
    for (const child of Array.from(from.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) {
        to.appendChild(document.createTextNode(child.textContent ?? ""));
      } else if (child instanceof Element && ALLOWED_TAGS.has(child.tagName)) {
        const clean = document.createElement(child.tagName.toLowerCase());
        if (child.tagName === "A") {
          const href = child.getAttribute("href") ?? "";
          if (/^https?:\/\//i.test(href)) {
            clean.setAttribute("href", href);
            clean.setAttribute("target", "_blank");
            clean.setAttribute("rel", "noopener noreferrer");
          }
        }
        copy(child, clean);
        to.appendChild(clean);
      } else if (child instanceof Element) {
        copy(child, to);
      }
    }
  };
  copy(parsed.body, out);
  return out;
}

function renderSummary(story: Story): HTMLElement {
  const { summary } = story;
  if (!summary) return el("p", { className: "summary pending", textContent: "Summary on its way…" });
  if (!summary.text) {
    return el("p", { className: "summary pending", textContent: summary.unavailableReason ?? "No summary available." });
  }
  return el("div", { className: "summary" }, [
    el("p", { textContent: summary.text }),
    el("span", { className: "source", textContent: `${SOURCE_LABEL[summary.source]} · ${summary.model}` }),
  ]);
}

function renderStory(story: Story): HTMLLIElement {
  const commentsButton = el("button", { type: "button", className: "comments-button" }, [
    icon(COMMENT_ICON),
    story.comments ? plural(story.comments, "comment", "comments") : "Discuss",
  ]);
  commentsButton.addEventListener("click", () => openThread(story, commentsButton));

  return el("li", { className: "story" }, [
    el("div", { className: "score", title: `${story.score} upvotes` }, [
      el("span", { className: "score-value", textContent: String(story.score) }),
      el("span", { className: "score-label", textContent: "points" }),
    ]),
    el("div", { className: "head" }, [
      el("h2", {}, [
        external(story.url, story.title),
        story.domain ? el("span", { className: "domain", textContent: ` (${story.domain})` }) : "",
      ]),
      el("p", { className: "meta", textContent: `by ${story.by} · ${timeAgo(story.time)}` }),
    ]),
    el("div", { className: "body" }, [renderSummary(story), el("div", { className: "actions" }, [commentsButton])]),
  ]);
}

function countReplies(node: CommentNode): number {
  return node.children.reduce((total, child) => total + 1 + countReplies(child), node.moreReplies);
}

function renderComment(node: CommentNode): HTMLElement {
  const replies = countReplies(node);
  const details = el("details", { className: "comment", open: true });
  details.append(
    el("summary", {}, [
      el("span", { className: "twisty" }),
      el("strong", { textContent: node.by }),
      el("span", { className: "muted", textContent: ` · ${timeAgo(node.time)}` }),
      replies ? el("span", { className: "collapsed-hint", textContent: ` · ${plural(replies, "reply", "replies")} hidden` }) : "",
    ]),
    el("div", { className: "comment-body" }, [sanitizeCommentHtml(node.html)]),
  );
  if (node.children.length || node.moreReplies) {
    details.append(
      el("div", { className: "replies" }, [
        ...node.children.map(renderComment),
        node.moreReplies
          ? external(hnItemUrl(node.id), `${plural(node.moreReplies, "more reply", "more replies")} on HN`, "more-replies")
          : "",
      ]),
    );
  }
  return details;
}

// --- Comment thread overlay -------------------------------------------------

let openStoryId: number | null = null;
let pushedHistory = false;
let returnFocus: HTMLElement | null = null;

async function loadThread(story: Story): Promise<void> {
  const holder = el("div", { className: "tree" }, [el("p", { className: "muted", textContent: "Loading comments…" })]);
  threadBody.replaceChildren(
    el("div", { className: "thread-story" }, [renderSummary(story)]),
    el("h3", { className: "thread-section", textContent: "Top comments" }),
    holder,
    external(story.hnUrl, "Read the full thread on HN →", "more"),
  );
  try {
    const res = await fetch(`/api/stories/${story.id}/comments`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { comments } = (await res.json()) as { comments: CommentNode[] };
    if (openStoryId !== story.id) return;
    holder.replaceChildren(
      ...(comments.length ? comments.map(renderComment) : [el("p", { className: "muted", textContent: "No comments yet." })]),
    );
  } catch (error) {
    if (openStoryId !== story.id) return;
    holder.replaceChildren(el("p", { className: "muted", textContent: `Couldn't load comments (${(error as Error).message}).` }));
  }
}

function openThread(story: Story, opener: HTMLElement | null, push = true): void {
  if (push) {
    history.pushState({ thread: story.id }, "", `#thread/${story.id}`);
    pushedHistory = true;
  }
  openStoryId = story.id;
  returnFocus = opener;

  threadTitle.replaceChildren(external(story.url, story.title));
  threadMeta.textContent = [
    story.domain,
    `${story.score} points`,
    `by ${story.by}`,
    timeAgo(story.time),
    plural(story.comments, "comment", "comments"),
  ]
    .filter(Boolean)
    .join(" · ");

  thread.hidden = false;
  thread.scrollTop = 0;
  document.body.classList.add("locked");
  void thread.offsetWidth;
  thread.classList.add("open");
  threadClose.focus({ preventScroll: true });
  void loadThread(story);
}

function hideThread(): void {
  if (openStoryId === null) return;
  openStoryId = null;
  thread.classList.remove("open");
  document.body.classList.remove("locked");
  const finish = () => {
    if (openStoryId === null) thread.hidden = true;
  };
  if (reducedMotion.matches) finish();
  else window.setTimeout(finish, 320);
  returnFocus?.focus({ preventScroll: true });
}

function closeThread(): void {
  if (pushedHistory) {
    history.back();
  } else {
    history.replaceState(null, "", location.pathname);
    hideThread();
  }
}

function threadIdFromUrl(): number | null {
  const match = /^#thread\/(\d+)$/.exec(location.hash);
  return match ? Number(match[1]) : null;
}

window.addEventListener("popstate", () => {
  const id = threadIdFromUrl();
  const story = id === null ? undefined : stories.find((s) => s.id === id);
  pushedHistory = false;
  if (story) openThread(story, null, false);
  else hideThread();
});

threadClose.addEventListener("click", closeThread);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && openStoryId !== null) closeThread();
});

// --- Story list ---------------------------------------------------------------

let pollTimer: number | undefined;
let firstLoad = true;

async function loadStories(): Promise<void> {
  try {
    const res = await fetch("/api/stories");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as StoriesResponse;
    stories = data.stories;
    list.replaceChildren(...stories.map(renderStory));

    const updated = data.updatedAt ? `Updated ${new Date(data.updatedAt).toLocaleTimeString()}` : "Not loaded yet";
    status.textContent = data.refreshing ? `${updated} · summarizing…` : updated;
    if (!stories.length && !data.refreshing) status.textContent = "No stories yet. Try refreshing.";

    if (firstLoad) {
      firstLoad = false;
      const story = stories.find((s) => s.id === threadIdFromUrl());
      if (story) openThread(story, null, false);
    }

    window.clearTimeout(pollTimer);
    pollTimer = window.setTimeout(loadStories, data.refreshing ? 5_000 : 120_000);
  } catch (error) {
    status.textContent = `Couldn't reach the server (${(error as Error).message}).`;
    window.clearTimeout(pollTimer);
    pollTimer = window.setTimeout(loadStories, 15_000);
  }
}

refreshButton.addEventListener("click", async () => {
  refreshButton.disabled = true;
  await fetch("/api/refresh", { method: "POST", headers: { "content-type": "application/json" } }).catch(() => undefined);
  await loadStories();
  refreshButton.disabled = false;
});

void loadStories();

export {};
