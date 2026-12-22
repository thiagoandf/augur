import type { GroqSettings } from "../settings.ts";
import {
  buildUserText,
  ProviderAuthError,
  ProviderQuotaError,
  SYSTEM_PROMPT,
  type SummaryInput,
  type SummaryProvider,
} from "../summarize.ts";

const API = "https://api.groq.com/openai/v1";
const COMPLETION_TOKENS = 800;
const PROMPT_OVERHEAD_TOKENS = 300;
const CHARS_PER_TOKEN = 3.5;
const MAX_RETRIES = 3;

interface ChatCompletion {
  model: string;
  choices: { message: { content: string | null }; finish_reason: string }[];
}

interface ModelList {
  data: { id: string; active?: boolean }[];
}

export interface GroqReportedLimits {
  tokensPerMinute: number | null;
  tokensRemaining: number | null;
  requestsPerDay: number | null;
  requestsRemaining: number | null;
  requestsResetIn: string | null;
  seenAt: string;
}

class RequestTooLargeError extends Error {}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Groq durations look like "29.017s", "14m24s", "1h2m3s" or "250ms".
export function parseGroqDuration(value: string | null): number | null {
  if (!value) return null;
  let ms = 0;
  let matched = false;
  for (const [, amount, unit] of value.matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)) {
    matched = true;
    ms += Number(amount) * { ms: 1, s: 1000, m: 60_000, h: 3_600_000 }[unit as "ms" | "s" | "m" | "h"];
  }
  return matched ? Math.ceil(ms) : null;
}

export function maxInputChars(maxTokensPerRequest: number): number {
  return Math.max(1_500, Math.floor((maxTokensPerRequest - COMPLETION_TOKENS - PROMPT_OVERHEAD_TOKENS) * CHARS_PER_TOKEN));
}

const estimateTokens = (chars: number) => Math.ceil(chars / CHARS_PER_TOKEN) + PROMPT_OVERHEAD_TOKENS + COMPLETION_TOKENS;

// Groq's limits apply per account, so every request goes through one queue
// that spaces requests out and waits whenever the token budget runs low.
const limiter = {
  queue: Promise.resolve() as Promise<unknown>,
  nextRequestAt: 0,
  tokensRemaining: Number.POSITIVE_INFINITY,
  tokensResetAt: 0,
  reported: null as GroqReportedLimits | null,
};

export function getGroqReportedLimits(): GroqReportedLimits | null {
  return limiter.reported;
}

function waitForTurn(estimatedTokens: number, requestsPerMinute: number): Promise<void> {
  const turn = limiter.queue.then(async () => {
    const now = Date.now();
    let wait = Math.max(0, limiter.nextRequestAt - now);
    if (limiter.tokensRemaining < estimatedTokens && limiter.tokensResetAt > now) {
      wait = Math.max(wait, limiter.tokensResetAt - now);
    }
    if (wait > 0) await sleep(wait);
    limiter.nextRequestAt = Date.now() + Math.ceil(60_000 / requestsPerMinute);
    limiter.tokensRemaining -= estimatedTokens;
  });
  limiter.queue = turn.catch(() => undefined);
  return turn;
}

function recordHeaders(headers: Headers): void {
  const num = (name: string) => {
    const raw = headers.get(name);
    return raw === null || raw === "" || Number.isNaN(Number(raw)) ? null : Number(raw);
  };
  const tokensRemaining = num("x-ratelimit-remaining-tokens");
  if (tokensRemaining === null) return;
  limiter.tokensRemaining = tokensRemaining;
  limiter.tokensResetAt = Date.now() + (parseGroqDuration(headers.get("x-ratelimit-reset-tokens")) ?? 60_000);
  limiter.reported = {
    tokensPerMinute: num("x-ratelimit-limit-tokens"),
    tokensRemaining,
    requestsPerDay: num("x-ratelimit-limit-requests"),
    requestsRemaining: num("x-ratelimit-remaining-requests"),
    requestsResetIn: headers.get("x-ratelimit-reset-requests"),
    seenAt: new Date().toISOString(),
  };
}

async function groqRequest<T>(apiKey: string | null, path: string, body?: unknown): Promise<{ data: T; headers: Headers }> {
  if (!apiKey) throw new ProviderAuthError("Groq: no API key. Add one in the dashboard or set GROQ_API_KEY.");
  const res = await fetch(`${API}${path}`, {
    method: body ? "POST" : "GET",
    headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60_000),
  });
  recordHeaders(res.headers);
  if (res.ok) return { data: (await res.json()) as T, headers: res.headers };

  const detail = (await res.text()).slice(0, 400);
  if (res.status === 401 || res.status === 403) throw new ProviderAuthError(`Groq rejected the API key (${res.status}).`);
  if (res.status === 413 || /request too large/i.test(detail)) throw new RequestTooLargeError(detail);
  if (res.status === 429 && /per day/i.test(detail)) {
    const reset = res.headers.get("x-ratelimit-reset-requests");
    throw new ProviderQuotaError(`Groq daily limit reached${reset ? `, next request allowed in ${reset}` : ""}.`);
  }
  if (res.status === 429 || res.status >= 500) {
    const retryAfter = Number(res.headers.get("retry-after"));
    throw Object.assign(new Error(`Groq ${path} returned ${res.status}: ${detail}`), {
      retryAfterMs: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : null,
    });
  }
  throw new Error(`Groq ${path} returned ${res.status}: ${detail}`);
}

export function stripReasoning(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
}

export function createGroqProvider(apiKey: string | null, model: string, limits: GroqSettings): SummaryProvider {
  const isGptOss = model.startsWith("openai/gpt-oss");

  async function complete(input: SummaryInput, maxChars: number, attempt = 0): Promise<ChatCompletion> {
    const userText = buildUserText(input, maxChars);
    await waitForTurn(estimateTokens(SYSTEM_PROMPT.length + userText.length), limits.requestsPerMinute);
    try {
      const { data } = await groqRequest<ChatCompletion>(apiKey, "/chat/completions", {
        model,
        max_completion_tokens: COMPLETION_TOKENS,
        ...(isGptOss ? { reasoning_effort: "low" } : {}),
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: userText },
        ],
      });
      return data;
    } catch (error) {
      if (attempt >= MAX_RETRIES) throw error;
      if (error instanceof RequestTooLargeError) return complete(input, Math.floor(maxChars / 2), attempt + 1);
      const retryAfterMs = (error as { retryAfterMs?: number | null }).retryAfterMs;
      if (retryAfterMs !== undefined) {
        await sleep(retryAfterMs ?? 2 ** attempt * 5_000);
        return complete(input, maxChars, attempt + 1);
      }
      throw error;
    }
  }

  return {
    supportsPdf: false,

    async summarize(input) {
      const completion = await complete(input, maxInputChars(limits.maxTokensPerRequest));
      const choice = completion.choices[0];
      const text = stripReasoning(choice?.message.content ?? "");
      if (!text && choice?.finish_reason === "length") {
        throw new Error("Groq ran out of output tokens before answering; will retry next refresh.");
      }
      return text
        ? { text, model: completion.model }
        : { text: null, model: completion.model, unavailableReason: "The model returned an empty summary." };
    },

    async listModels() {
      const { data } = await groqRequest<ModelList>(apiKey, "/models");
      return data.data
        .filter((m) => m.active !== false && !/whisper|tts|guard/i.test(m.id))
        .map((m) => m.id)
        .sort();
    },
  };
}
