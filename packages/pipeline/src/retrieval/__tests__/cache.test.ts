import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createCache } from "../cache";
import type { Study } from "@egm/shared";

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
    expect(await cache.get("pubmed", "ustekinumab")).toBeNull();

    await cache.set("pubmed", "ustekinumab", { hits: [sampleStudy], hit_count: 1 });
    const hit = await cache.get("pubmed", "ustekinumab");
    expect(hit).not.toBeNull();
    expect(hit?.hits).toEqual([sampleStudy]);
    expect(hit?.hit_count).toBe(1);
  });

  it("distinguishes cache keys by source and by exact query string", async () => {
    const cache = createCache({ dir });
    await cache.set("pubmed", "ustekinumab", { hits: [sampleStudy], hit_count: 1 });
    expect(await cache.get("clinicaltrials.gov", "ustekinumab")).toBeNull();
    expect(await cache.get("pubmed", "ustekinumab AND arthritis")).toBeNull();
  });

  it("expires entries after the 7-day TTL using the injectable clock", async () => {
    let now = 0;
    const cache = createCache({ dir, now: () => now });
    await cache.set("pubmed", "ustekinumab", { hits: [sampleStudy], hit_count: 1 });

    now += 6 * 24 * 60 * 60 * 1000; // 6 days later: still fresh
    expect(await cache.get("pubmed", "ustekinumab")).not.toBeNull();

    now += 2 * 24 * 60 * 60 * 1000; // 8 days total: expired
    expect(await cache.get("pubmed", "ustekinumab")).toBeNull();
  });

  it("persists to a file under the configured dir so a new cache instance sees prior writes", async () => {
    const cacheA = createCache({ dir });
    await cacheA.set("pubmed", "ustekinumab", { hits: [sampleStudy], hit_count: 1 });

    const cacheB = createCache({ dir });
    const hit = await cacheB.get("pubmed", "ustekinumab");
    expect(hit?.hits).toEqual([sampleStudy]);
  });
});
