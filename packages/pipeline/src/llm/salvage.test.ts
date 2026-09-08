import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { salvageJsonArray } from "./salvage.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixturesDir = path.resolve(here, "../../fixtures/llm");

describe("salvageJsonArray", () => {
  it("recovers all complete records and drops the truncated trailing fragment", () => {
    const truncated = readFileSync(path.join(fixturesDir, "classify-truncated.txt"), "utf8");
    const recovered = salvageJsonArray(truncated, "classifications");
    // Fixture has 5 records started; the 5th ("s5") is cut mid-object -> N-1 = 4 recovered.
    expect(recovered).toHaveLength(4);
    expect(recovered.map((r) => (r as { id: string }).id)).toEqual(["s1", "s2", "s3", "s4"]);
  });

  it("handles nested braces and strings containing braces/quotes", () => {
    const text = String.raw`{"decisions":[{"id":"a","reason":"has a { brace } and \"quote\""},{"id":"b","reason":"fi`;
    const recovered = salvageJsonArray(text, "decisions");
    expect(recovered).toEqual([{ id: "a", reason: 'has a { brace } and "quote"' }]);
  });

  it("returns an empty array when the array key is not found", () => {
    expect(salvageJsonArray(`{"other":[{"id":"a"}]}`, "decisions")).toEqual([]);
  });

  it("returns all records when the array is actually complete", () => {
    const text = `{"gaps":[{"q":"a"},{"q":"b"}]}`;
    expect(salvageJsonArray(text, "gaps")).toEqual([{ q: "a" }, { q: "b" }]);
  });

  it("returns an empty array when the array is truncated before any complete object", () => {
    const text = `{"decisions":[{"id":"a","inc`;
    expect(salvageJsonArray(text, "decisions")).toEqual([]);
  });
});
