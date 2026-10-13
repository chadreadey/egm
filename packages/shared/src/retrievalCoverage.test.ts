import { describe, expect, it } from "vitest";
import { retrievalCoverage, summarizeRetrieval } from "./retrievalCoverage";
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

describe("summarizeRetrieval", () => {
  const at = "2026-10-11T00:00:00.000Z";

  it("sums capped queries, records past the cap, and unread records separately", () => {
    expect(
      summarizeRetrieval([
        { source: "pubmed", query_string: "a", hit_count: 230, fetched_count: 230, cap: 300, executed_at: at },
        { source: "clinicaltrials.gov", query_string: "b", hit_count: 808, fetched_count: 300, cap: 300, executed_at: at },
        { source: "pubmed", query_string: "c", hit_count: 29, fetched_count: 27, cap: 300, executed_at: at },
      ]),
    ).toEqual({ capped_queries: 1, beyond_cap_count: 508, unread_count: 2 });
  });

  it("reports nothing short when every matched record was fetched", () => {
    expect(summarizeRetrieval([{ source: "pubmed", query_string: "a", hit_count: 3, fetched_count: 3, cap: 300, executed_at: at }]))
      .toEqual({ capped_queries: 0, beyond_cap_count: 0, unread_count: 0 });
  });

  it("is unknown, not zero, when any query predates fetched_count", () => {
    expect(summarizeRetrieval([{ source: "pubmed", query_string: "a", hit_count: 3, executed_at: at }])).toBeUndefined();
    expect(summarizeRetrieval([])).toBeUndefined();
  });
});
