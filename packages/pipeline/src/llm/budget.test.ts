import { describe, expect, it } from "vitest";
import { maxTokensFor, shrinkBatch } from "./budget.js";

describe("maxTokensFor", () => {
  it("sizes max_tokens as records x est + 40% headroom by default", () => {
    // 10 records x 100 tokens = 1000, +40% headroom = 1400
    expect(maxTokensFor({ records: 10, estTokensPerRecord: 100 })).toBe(1400);
  });

  it("honors a custom headroom", () => {
    expect(maxTokensFor({ records: 10, estTokensPerRecord: 100, headroom: 0.2 })).toBe(1200);
  });

  it("clamps to a cap when provided", () => {
    expect(maxTokensFor({ records: 100, estTokensPerRecord: 100, cap: 4096 })).toBe(4096);
  });

  it("does not clamp when under the cap", () => {
    expect(maxTokensFor({ records: 1, estTokensPerRecord: 100, cap: 4096 })).toBe(140);
  });
});

describe("shrinkBatch", () => {
  it("returns the full record count when it fits under the cap", () => {
    expect(shrinkBatch({ records: 5, estTokensPerRecord: 100, cap: 4096 })).toBe(5);
  });

  it("shrinks to the largest batch that fits under the cap", () => {
    // per-record budget = 100 * 1.4 = 140; cap 500 -> floor(500/140) = 3
    expect(shrinkBatch({ records: 10, estTokensPerRecord: 100, cap: 500 })).toBe(3);
  });

  it("never returns 0 for a positive record count — always at least 1", () => {
    expect(shrinkBatch({ records: 10, estTokensPerRecord: 10000, cap: 100 })).toBe(1);
  });

  it("returns 0 only when there are no records to begin with", () => {
    expect(shrinkBatch({ records: 0, estTokensPerRecord: 100, cap: 4096 })).toBe(0);
  });
});
