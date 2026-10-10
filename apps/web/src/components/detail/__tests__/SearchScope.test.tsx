import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import type { ExecutedQuery } from "@egm/shared";
import { SearchScope } from "../SearchScope";

// EGM-37: a query's count in the detail panel must be what entered the run, not what the
// source matched — a reader using it to judge "nothing exists here" must see when the run
// stopped fetching.
const q = (over: Partial<ExecutedQuery>): ExecutedQuery => ({
  source: "pubmed",
  query_string: "drug AND outcome",
  hit_count: 0,
  executed_at: "2026-10-10T00:00:00Z",
  ...over,
});

describe("SearchScope — per-query counts", () => {
  it("shows a single number when everything matched was fetched", () => {
    render(<SearchScope queries={[q({ query_string: "complete", hit_count: 165, fetched_count: 165, cap: 300 })]} tentativeCount={0} quarantinedCount={0} />);
    const row = screen.getByTitle(/complete/).closest("li")!;
    expect(row).toHaveTextContent("165");
    expect(row).not.toHaveTextContent(/of/);
  });

  it("shows fetched of matched when the run holds fewer than the source matched", () => {
    render(<SearchScope queries={[q({ query_string: "capped", hit_count: 705, fetched_count: 300, cap: 300 })]} tentativeCount={0} quarantinedCount={0} />);
    const row = screen.getByTitle(/capped/).closest("li")!;
    expect(row).toHaveTextContent("300 of 705");
  });

  it("shows the matched count alone for a run recorded before fetched_count existed", () => {
    render(<SearchScope queries={[q({ query_string: "legacy", hit_count: 214 })]} tentativeCount={0} quarantinedCount={0} />);
    const row = screen.getByTitle(/legacy/).closest("li")!;
    expect(row).toHaveTextContent("214");
    expect(row).not.toHaveTextContent(/of/);
  });
});
