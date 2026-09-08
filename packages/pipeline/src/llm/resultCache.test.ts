import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ResultCache, withResultCache } from "./resultCache.js";

describe("ResultCache / withResultCache", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "egm-result-cache-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const key = {
    study_id: "s1",
    prompt_hash: "hash1",
    taxonomy_version: "v1",
    model_id: "test-model",
  };

  it("a cache hit skips the client (compute is not called)", async () => {
    const cache = new ResultCache(dir);
    let computeCalls = 0;

    const first = await withResultCache(cache, key, async () => {
      computeCalls++;
      return { value: "A" };
    });
    const second = await withResultCache(cache, key, async () => {
      computeCalls++;
      return { value: "B" };
    });

    expect(first).toEqual({ value: "A" });
    expect(second).toEqual({ value: "A" }); // served from cache, not recomputed
    expect(computeCalls).toBe(1);
  });

  it("bypass forces a call even when a cached value exists", async () => {
    const cache = new ResultCache(dir);
    let computeCalls = 0;

    await withResultCache(cache, key, async () => {
      computeCalls++;
      return { value: "A" };
    });
    const second = await withResultCache(
      cache,
      key,
      async () => {
        computeCalls++;
        return { value: "B" };
      },
      { bypass: true },
    );

    expect(second).toEqual({ value: "B" });
    expect(computeCalls).toBe(2);
  });

  it("keys are distinct across study_id, prompt_hash, taxonomy_version, and model_id", async () => {
    const cache = new ResultCache(dir);
    await withResultCache(cache, key, async () => ({ value: "base" }));

    const variants = [
      { ...key, study_id: "s2" },
      { ...key, prompt_hash: "hash2" },
      { ...key, taxonomy_version: "v2" },
      { ...key, model_id: "other-model" },
    ];

    for (const variantKey of variants) {
      let called = false;
      const result = await withResultCache(cache, variantKey, async () => {
        called = true;
        return { value: "distinct" };
      });
      expect(called).toBe(true);
      expect(result).toEqual({ value: "distinct" });
    }
  });
});
