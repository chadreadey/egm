// Study-level result cache keyed (study_id, prompt_hash, taxonomy_version, model_id) -> result.
// File-backed JSON (one file per key) so it survives process restarts within a run/session.
//
// `bypass: true` MUST be honored by every read path here. The eval variance harness (M2) reruns
// the identical (study_id, prompt_hash, taxonomy_version, model_id) key multiple times on
// purpose, to measure how much the model's own sampling variance affects classification
// accuracy. A cache that served the first result for every subsequent "identical" call would
// silently collapse all those runs to one frozen answer and make the variance measurement
// report zero variance — not because the model is deterministic, but because the harness never
// asked it again. `bypass` exists so that harness can disable the cache without disabling it
// for production traffic.

import { promises as fs } from "node:fs";
import path from "node:path";

export interface ResultCacheKey {
  study_id: string;
  prompt_hash: string;
  taxonomy_version: string;
  model_id: string;
}

function keyId(key: ResultCacheKey): string {
  return [key.study_id, key.prompt_hash, key.taxonomy_version, key.model_id]
    .map((part) => encodeURIComponent(part))
    .join("__");
}

export class ResultCache {
  constructor(private readonly cacheDir: string) {}

  private fileFor(key: ResultCacheKey): string {
    return path.join(this.cacheDir, `${keyId(key)}.json`);
  }

  async get<T>(key: ResultCacheKey): Promise<T | undefined> {
    try {
      const raw = await fs.readFile(this.fileFor(key), "utf8");
      return JSON.parse(raw) as T;
    } catch (err) {
      if (isNotFound(err)) return undefined;
      throw err;
    }
  }

  async set<T>(key: ResultCacheKey, value: T): Promise<void> {
    await fs.mkdir(this.cacheDir, { recursive: true });
    await fs.writeFile(this.fileFor(key), JSON.stringify(value), "utf8");
  }
}

function isNotFound(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && (err as { code: unknown }).code === "ENOENT";
}

export interface WithResultCacheOptions {
  /** Skip the cache read (and still write the fresh result) — see the module-level comment on
   * why the eval variance harness needs this. Defaults to false. */
  bypass?: boolean;
}

/** Reads `key` from `cache` unless `bypass` is set; on a miss (or bypass) calls `compute()` and
 * writes the result back. `compute` is never called when there is a cache hit and bypass is
 * false. */
export async function withResultCache<T>(
  cache: ResultCache,
  key: ResultCacheKey,
  compute: () => Promise<T>,
  options: WithResultCacheOptions = {},
): Promise<T> {
  if (!options.bypass) {
    const cached = await cache.get<T>(key);
    if (cached !== undefined) return cached;
  }
  const value = await compute();
  await cache.set(key, value);
  return value;
}
