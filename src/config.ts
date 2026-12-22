function intFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer, got "${raw}"`);
  }
  return value;
}

export const config = {
  port: intFromEnv("PORT", 3000),
  refreshMinutes: intFromEnv("REFRESH_MINUTES", 30),
  storyCount: intFromEnv("STORY_COUNT", 30),
  topCommentCount: intFromEnv("TOP_COMMENT_COUNT", 5),
  summaryConcurrency: intFromEnv("SUMMARY_CONCURRENCY", 4),
  dataDir: process.env.DATA_DIR ?? "data",
  userAgent: "augur/1.0 (Hacker News summarizer)",
};
