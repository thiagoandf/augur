import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import { isIP } from "node:net";
import { config } from "./config.ts";

const MAX_HTML_BYTES = 5 * 1024 * 1024;
const MAX_PDF_BYTES = 10 * 1024 * 1024;
export const MAX_TEXT_CHARS = 40_000;

export type ArticleContent =
  | { kind: "text"; title: string | null; text: string }
  | { kind: "pdf"; base64: string };

// The server fetches whatever URL a story links to, so refuse anything that
// points back into the local network.
export function isFetchableUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    return false;
  }
  if (isIP(host) === 6) return false;
  if (isIP(host) === 4) {
    const [a, b] = host.split(".").map(Number);
    if (a === 10 || a === 127 || a === 0) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
  }
  return true;
}

async function readCapped(res: Response, maxBytes: number): Promise<Uint8Array | null> {
  const declared = Number(res.headers.get("content-length") ?? 0);
  if (declared > maxBytes || !res.body) return null;
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of res.body) {
    total += chunk.byteLength;
    if (total > maxBytes) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function normalizeWhitespace(text: string): string {
  return text
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function extractReadableText(html: string, url: string): { title: string | null; text: string } | null {
  const { document } = parseHTML(html);
  try {
    const base = document.createElement("base");
    base.setAttribute("href", url);
    document.head?.appendChild(base);
  } catch {
    // A missing <head> only affects relative links, which we don't use.
  }
  const article = new Readability(document as unknown as ConstructorParameters<typeof Readability>[0]).parse();
  const text = normalizeWhitespace(article?.textContent ?? "");
  if (text.length < 200) return null;
  return { title: article?.title ?? null, text: text.slice(0, MAX_TEXT_CHARS) };
}

export function htmlFragmentToText(html: string): string {
  const withBreaks = html.replace(/<p>/gi, "\n\n").replace(/<br\s*\/?>/gi, "\n");
  const { document } = parseHTML(`<!doctype html><html><body>${withBreaks}</body></html>`);
  return normalizeWhitespace(document.body.textContent ?? "");
}

export async function fetchArticle(url: string, options: { allowPdf: boolean }): Promise<ArticleContent | null> {
  if (!isFetchableUrl(url)) return null;
  const res = await fetch(url, {
    redirect: "follow",
    signal: AbortSignal.timeout(15_000),
    headers: {
      "user-agent": config.userAgent,
      accept: "text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.5",
    },
  });
  if (!res.ok || !isFetchableUrl(res.url || url)) return null;

  const type = (res.headers.get("content-type") ?? "").toLowerCase();
  if (type.includes("application/pdf")) {
    if (!options.allowPdf) return null;
    const bytes = await readCapped(res, MAX_PDF_BYTES);
    return bytes ? { kind: "pdf", base64: Buffer.from(bytes).toString("base64") } : null;
  }
  if (type.includes("html") || type.includes("xml") || type === "") {
    const bytes = await readCapped(res, MAX_HTML_BYTES);
    if (!bytes) return null;
    const extracted = extractReadableText(new TextDecoder().decode(bytes), res.url || url);
    return extracted ? { kind: "text", ...extracted } : null;
  }
  if (type.startsWith("text/")) {
    const bytes = await readCapped(res, MAX_HTML_BYTES);
    if (!bytes) return null;
    const text = normalizeWhitespace(new TextDecoder().decode(bytes)).slice(0, MAX_TEXT_CHARS);
    return text.length >= 200 ? { kind: "text", title: null, text } : null;
  }
  return null;
}
