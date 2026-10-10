import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createCache } from "../cache";
import type { Study } from "@egm/shared";

const WANT = { cap: 300, sort: "relevance" };

const sampleStudy: Study = {
  id: "1",
  pmid: "1",
  title: "Sample study",
  source: "pubmed",
  source_tier: "indexed",
  needs_review: false,
};

describe("createCache", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "egm-cache-test-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("returns null on a miss and the stored entry on a hit", async () => {
    const cache = createCache({ dir });
    expect(await cache.get("pubmed", "ustekinumab", WANT)).toBeNull();

    await cache.set("pubmed", "ustekinumab", { hits: [sampleStudy], hit_count: 1, sort: "relevance", cap: 300 });
    const hit = await cache.get("pubmed", "ustekinumab", WANT);
    expect(hit).not.toBeNull();
    expect(hit?.hits).toEqual([sampleStudy]);
    expect(hit?.hit_count).toBe(1);
  });

  it("distinguishes cache keys by source and by exact query string", async () => {
    const cache = createCache({ dir });
    await cache.set("pubmed", "ustekinumab", { hits: [sampleStudy], hit_count: 1, sort: "relevance", cap: 300 });
    expect(await cache.get("clinicaltrials.gov", "ustekinumab", WANT)).toBeNull();
    expect(await cache.get("pubmed", "ustekinumab AND arthritis", WANT)).toBeNull();
  });

  it("expires entries after the 7-day TTL using the injectable clock", async () => {
    let now = 0;
    const cache = createCache({ dir, now: () => now });
    await cache.set("pubmed", "ustekinumab", { hits: [sampleStudy], hit_count: 1, sort: "relevance", cap: 300 });

    now += 6 * 24 * 60 * 60 * 1000; // 6 days later: still fresh
    expect(await cache.get("pubmed", "ustekinumab", WANT)).not.toBeNull();

    now += 2 * 24 * 60 * 60 * 1000; // 8 days total: expired
    expect(await cache.get("pubmed", "ustekinumab", WANT)).toBeNull();
  });

  it("persists to a file under the configured dir so a new cache instance sees prior writes", async () => {
    const cacheA = createCache({ dir });
    await cacheA.set("pubmed", "ustekinumab", { hits: [sampleStudy], hit_count: 1, sort: "relevance", cap: 300 });

    const cacheB = createCache({ dir });
    const hit = await cacheB.get("pubmed", "ustekinumab", WANT);
    expect(hit?.hits).toEqual([sampleStudy]);
  });
});

// EGM-37: an entry is only a hit if it was fetched under at least the ceiling now requested and
// in the same order. The pre-cap cache held 20 records for a 214-hit query; serving that at cap
// 300 would have quietly kept the ceiling this change exists to lift.
describe("createCache — cap and sort staleness", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "egm-cache-cap-test-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const want = { cap: 300, sort: "relevance" };
  const studies = (n: number): Study[] =>
    Array.from({ length: n }, (_, i) => ({ ...sampleStudy, id: String(i), pmid: String(i) }));

  it("misses on an entry that was capped below the ceiling now requested", async () => {
    const cache = createCache({ dir });
    await cache.set("pubmed", "ustekinumab", { hits: studies(20), hit_count: 214, sort: "relevance", cap: 20 });
    expect(await cache.get("pubmed", "ustekinumab", want)).toBeNull();
  });

  it("hits when the requested cap is no larger than the one the entry was fetched under", async () => {
    const cache = createCache({ dir });
    await cache.set("pubmed", "ustekinumab", { hits: studies(20), hit_count: 214, sort: "relevance", cap: 20 });
    expect(await cache.get("pubmed", "ustekinumab", { cap: 20, sort: "relevance" })).not.toBeNull();
  });

  it("hits at any cap when the entry was not capped, even if it holds fewer records than hit_count", async () => {
    // A source can count a record its fetch endpoint then declines to return (PubMed book records,
    // say). Refetching cannot make that entry more complete, so it must not be treated as stale —
    // or the demo run would re-hit NCBI on every repeat, which retrieval-layer.md forbids.
    const cache = createCache({ dir });
    await cache.set("pubmed", "ustekinumab", { hits: studies(3), hit_count: 4, sort: "relevance", cap: 20 });
    expect(await cache.get("pubmed", "ustekinumab", want)).not.toBeNull();
  });

  it("misses on an entry fetched in a different order", async () => {
    const cache = createCache({ dir });
    await cache.set("pubmed", "ustekinumab", { hits: studies(4), hit_count: 4, sort: "pub_date", cap: 300 });
    expect(await cache.get("pubmed", "ustekinumab", want)).toBeNull();
  });

  it("misses on a pre-cap entry that recorded no sort at all", async () => {
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, "retrieval-cache.json"),
      JSON.stringify({ "pubmed::ustekinumab": { hits: studies(4), hit_count: 4, cached_at: new Date().toISOString() } }),
    );
    const cache = createCache({ dir });
    expect(await cache.get("pubmed", "ustekinumab", want)).toBeNull();
  });
});
