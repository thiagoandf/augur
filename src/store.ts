import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Snapshot, Summary } from "./types.ts";

const SUMMARY_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type SummaryCache = Map<number, Summary>;

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return fallback;
    throw error;
  }
}

async function writeJsonAtomic(file: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(value, null, 2));
  await rename(tmp, file);
}

export class Store {
  private readonly summariesFile: string;
  private readonly snapshotFile: string;

  constructor(dataDir: string) {
    this.summariesFile = path.join(dataDir, "summaries.json");
    this.snapshotFile = path.join(dataDir, "stories.json");
  }

  async loadSummaries(): Promise<SummaryCache> {
    const raw = await readJson<Record<string, Summary>>(this.summariesFile, {});
    return new Map(Object.entries(raw).map(([id, summary]) => [Number(id), summary]));
  }

  async saveSummaries(cache: SummaryCache, keepIds: Set<number>, now = Date.now()): Promise<void> {
    for (const [id, summary] of cache) {
      if (!keepIds.has(id) && now - Date.parse(summary.createdAt) > SUMMARY_TTL_MS) cache.delete(id);
    }
    await writeJsonAtomic(this.summariesFile, Object.fromEntries(cache));
  }

  loadSnapshot(): Promise<Snapshot> {
    return readJson<Snapshot>(this.snapshotFile, { updatedAt: null, stories: [] });
  }

  saveSnapshot(snapshot: Snapshot): Promise<void> {
    return writeJsonAtomic(this.snapshotFile, snapshot);
  }
}
