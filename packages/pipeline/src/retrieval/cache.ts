// File-backed (source, query_string) -> hits cache, 7-day TTL.
// docs/01-architecture/retrieval-layer.md: "A repeated demo run must not re-hit NCBI."
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Study } from "@egm/shared";

export interface CacheEntry {
  hits: Study[];
  hit_count: number;
  /** ISO-8601 timestamp of when this entry was written. */
  cached_at: string;
}

export interface RetrievalCache {
  get(source: string, queryString: string): Promise<CacheEntry | null>;
  set(source: string, queryString: string, entry: { hits: Study[]; hit_count: number }): Promise<void>;
}

export interface CacheOptions {
  /** Directory the cache index file lives under. Default: data/cache/. */
  dir?: string;
  /** Time-to-live in ms. Default: 7 days. */
  ttlMs?: number;
  now?: () => number;
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function cacheKey(source: string, queryString: string): string {
  return `${source}::${queryString}`;
}

type CacheFile = Record<string, CacheEntry>;

export function createCache(opts: CacheOptions = {}): RetrievalCache {
  const dir = opts.dir ?? join("data", "cache");
  const ttlMs = opts.ttlMs ?? SEVEN_DAYS_MS;
  const now = opts.now ?? Date.now;
  const filePath = join(dir, "retrieval-cache.json");

  async function readFileStore(): Promise<CacheFile> {
    try {
      const raw = await readFile(filePath, "utf8");
      return JSON.parse(raw) as CacheFile;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === "ENOENT") return {};
      throw err;
    }
  }

  async function writeFileStore(store: CacheFile): Promise<void> {
    await mkdir(dirname(filePath), { recursive: true });
    await writeFile(filePath, JSON.stringify(store, null, 2), "utf8");
  }

  return {
    async get(source: string, queryString: string): Promise<CacheEntry | null> {
      const store = await readFileStore();
      const entry = store[cacheKey(source, queryString)];
      if (!entry) return null;
      const cachedAtMs = Date.parse(entry.cached_at);
      if (Number.isNaN(cachedAtMs) || now() - cachedAtMs > ttlMs) {
        return null;
      }
      return entry;
    },

    async set(source: string, queryString: string, entry: { hits: Study[]; hit_count: number }): Promise<void> {
      const store = await readFileStore();
      store[cacheKey(source, queryString)] = {
        hits: entry.hits,
        hit_count: entry.hit_count,
        cached_at: new Date(now()).toISOString(),
      };
      await writeFileStore(store);
    },
  };
}
