import { describe, expect, it } from "vitest";
import { retrievalCoverage } from "./retrievalCoverage";
import type { ExecutedQuery } from "./types";

const q = (over: Partial<ExecutedQuery>): ExecutedQuery => ({
  source: "pubmed",
  query_string: "drug AND outcome",
  hit_count: 0,
  executed_at: "2026-09-29T00:00:00Z",
  ...over,
});

// Two different reasons a run holds fewer records than the source matched, and they must never
// be reported as each other (FM-7: an error names its class, never a guessed cause).
describe("retrievalCoverage", () => {
  it("is complete when everything matched was fetched", () => {
    expect(retrievalCoverage(q({ hit_count: 165, fetched_count: 165, cap: 300 }))).toEqual({ capped: false, unread: 0 });
  });

  it("is capped when the source matched more than the ceiling", () => {
    expect(retrievalCoverage(q({ hit_count: 705, fetched_count: 300, cap: 300 }))).toEqual({ capped: true, unread: 0 });
  });

  it("counts records under the ceiling that were matched but not read, without calling it capped", () => {
    expect(retrievalCoverage(q({ hit_count: 126, fetched_count: 123, cap: 300 }))).toEqual({ capped: false, unread: 3 });
  });

  it("reports both when a capped query also lost records inside the ceiling", () => {
    expect(retrievalCoverage(q({ hit_count: 705, fetched_count: 298, cap: 300 }))).toEqual({ capped: true, unread: 2 });
  });

  it("treats a run recorded before fetched_count existed as unknown: neither capped nor unread", () => {
    expect(retrievalCoverage(q({ hit_count: 214 }))).toEqual({ capped: false, unread: 0 });
  });

  it("never reports a negative unread count", () => {
    expect(retrievalCoverage(q({ hit_count: 2, fetched_count: 3, cap: 300 })).unread).toBe(0);
  });
});
