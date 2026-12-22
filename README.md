# Augur

The Hacker News front page, sorted by upvotes, with a short AI-written summary under each story so you can decide what's worth opening.

- Shows the 30 stories currently on the front page, highest score first.
- Each story has a 2–3 sentence summary written by Claude or a Groq-hosted model.
- Clicking a title opens the story. The comments button slides in a thread view: the top 5 comments with their replies as a collapsible tree.
- A settings dashboard at `/admin` sets the provider, API keys, model and Groq rate limits.
- Light/dark switch in the header (defaults to your system setting).

## Run it

Needs Node 24 or newer.

```bash
npm install
npm start            # or: npm run dev  (restarts on file changes)
```

Open http://localhost:3000. Then pick a provider at http://localhost:3000/admin:

- **Anthropic:** paste an API key in the dashboard, or set `ANTHROPIC_API_KEY` in `.env` (copy `.env.example`), or sign in with `ant auth login`. ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
- **Groq:** paste a key from https://console.groq.com/keys, or set `GROQ_API_KEY`.

**Load models** lists the provider's models, using the key you've typed even before you save it.

Groq's free tier is tight (for `openai/gpt-oss-20b`: 8,000 tokens/minute, 100 requests/day). Augur sends Groq requests one at a time, spaced to your **Requests per minute** setting, trims each prompt to **Max tokens per request**, and waits when Groq's rate-limit headers say the minute's token budget is spent. When the daily limit runs out it stops until the next refresh. The dashboard shows the limits Groq last reported for your key.

## How it works

On startup and every `REFRESH_MINUTES`, the server pulls the top 30 stories from the [HN API](https://github.com/HackerNews/API). Only stories it hasn't seen before get summarized, so after the first run each refresh costs a few summaries. For each new story it reads, in this order:

1. the linked article (readable text extracted with Mozilla Readability; PDFs go straight to Claude),
2. the post text, for Ask/Show HN posts,
3. the top comments, when the page can't be read (paywalls, bot blocks).

Summaries are cached in `data/summaries.json` and say which source and model wrote them. Changing the model doesn't rewrite existing summaries. To do that, use **Clear and re-summarize** in the dashboard.

## Configuration

Set these in `.env` or the environment:

| Variable | Default | |
|---|---|---|
| `PORT` | `3000` | |
| `REFRESH_MINUTES` | `30` | How often to re-pull the front page |
| `STORY_COUNT` | `30` | |
| `TOP_COMMENT_COUNT` | `5` | |
| `SUMMARY_CONCURRENCY` | `4` | Stories summarized in parallel |
| `DATA_DIR` | `data` | Where the caches and settings live |
| `ANTHROPIC_API_KEY`, `GROQ_API_KEY` | | Used when no key is saved in the dashboard |

## Security notes

The server listens on `127.0.0.1` only and has no login. It rejects requests addressed to any other host name and accepts writes only as JSON. Saved keys sit in plain text in `data/settings.json` (mode 600, git-ignored), and the dashboard only ever shows their last 4 characters. Add authentication before you expose the server beyond your machine.

## Development

```bash
npm test             # unit tests (node:test)
npm run typecheck
```

The server runs TypeScript directly with Node's type stripping. Browser code in `web/` compiles to `public/*.js` with `npm run build:web`, which `start` and `dev` run for you.
