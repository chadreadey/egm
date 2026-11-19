/**
 * Hand-worked fixture. Six included studies:
 *   a  PMID 1, journal          inside q1's cap                      -> found via PubMed
 *   b  PMID 2 + NCT-B, journal  PubMed: beyond cap; registry: in cap -> found via ClinicalTrials.gov only
 *   c  PMID 3, journal          matches q1 but below the cap          -> beyond_cap
 *   d  abstract, no IDs, grey                                         -> no_database_id
 *   e  PMID 5, brand name only  drug clause does not match           -> drug_name_miss
 *   f  PMID 6, HTA, grey        drug matches, outcome filters drop   -> outcome_filter_miss
 *
 * recall           = found / all             = 2 / 6
 * indexed recall   = found / has an ID        = 2 / 5   (d has none)
 * reachable recall = found / full query hits  = 2 / 3   (a, b, c)
 * grey recall      = found grey / grey        = 0 / 2   (d, f)
 * brand-only       = found / synonym_only     = 0 / 1   (e)
 * lost to the cap  = 1 (c)
 */
import { describe, expect, it } from "vitest";
import { aggregate, scoreCase, scoreSearchGold } from "./score";
import { renderSearchReport } from "./report";
import type { SearchGoldCase, SearchGoldItem, SearchRun } from "./types";

const v = { status: "verified" as const, method: "test", checked_at: "2026-11-18" };
function item(id: string, over: Partial<SearchGoldItem>): SearchGoldItem {
  return { item_id: `t:${id}`, label: id, ids: {}, kind: "journal_article", grey: false, synonym_only: false, verification: v, ...over };
}

const gold: SearchGoldCase = {
  case_id: "t",
  schema_version: 1,
  headline: true,
  drug: { query_name: "drugx", also_known_as: ["Brandx"] },
  indication: "test",
  review: { citation: "test", review_type: "systematic", search_date: "2026", databases: [], search_strings: [] },
  items: [
    item("a", { ids: { pmid: "1" } }),
    item("b", { ids: { pmid: "2", nct: "NCT-B" } }),
    item("c", { ids: { pmid: "3" } }),
    item("d", { kind: "conference_abstract", grey: true, synonym_only: null }),
    item("e", { ids: { pmid: "5" }, synonym_only: true }),
    item("f", { ids: { pmid: "6" }, kind: "hta_report", grey: true }),
  ],
};

const run: SearchRun = {
  schema_version: 1,
  case_id: "t",
  mode: "live",
  captured_at: "2026-11-18",
  provenance: "fixture",
  queries: [
    { source: "pubmed", query_string: "q1", cap: 300, hit_count: 900, retrieved_ids: null, gold_ids_within_cap: ["1"], gold_ids_reachable: ["1", "2", "3"] },
    { source: "pubmed", query_string: "q2", cap: 300, hit_count: 50, retrieved_ids: ["9", "8"], gold_ids_within_cap: null },
    { source: "clinicaltrials.gov", query_string: "drugx", cap: 300, hit_count: 40, retrieved_ids: null, gold_ids_within_cap: ["NCT-B"] },
  ],
  diagnostics: {
    pubmed_reachable: ["1", "2", "3"],
    pubmed_drug_clause_misses: ["5"],
    pubmed_drug_clause_matches_but_outcome_filters_drop: ["6"],
  },
};

describe("scoreCase", () => {
  const s = scoreCase(gold, run);

  it("matches the hand-worked shares", () => {
    expect(s.recall).toEqual({ numerator: 2, denominator: 6, value: 2 / 6 });
    expect(s.indexed_recall).toEqual({ numerator: 2, denominator: 5, value: 2 / 5 });
    expect(s.reachable_recall).toEqual({ numerator: 2, denominator: 3, value: 2 / 3 });
    expect(s.grey_recall).toEqual({ numerator: 0, denominator: 2, value: 0 });
    expect(s.synonym_only_recall).toEqual({ numerator: 0, denominator: 1, value: 0 });
    expect(s.lost_to_cap).toBe(1);
    expect(s.found_via_pubmed).toBe(1);
    expect(s.found_via_ctgov_only).toBe(1);
  });

  it("gives each miss its reason", () => {
    const reasons = Object.fromEntries(s.items.map((i) => [i.label, i.miss_reason ?? "found"]));
    expect(reasons).toEqual({
      a: "found",
      b: "found",
      c: "beyond_cap",
      d: "no_database_id",
      e: "drug_name_miss",
      f: "outcome_filter_miss",
    });
  });

  it("calls a reachable miss not_checked when a query that could hold it was never checked", () => {
    const unchecked: SearchRun = {
      ...run,
      queries: [{ source: "pubmed", query_string: "q1", cap: 300, hit_count: 900, retrieved_ids: null, gold_ids_within_cap: null }],
    };
    const c = scoreCase(gold, unchecked).items.find((i) => i.label === "c")!;
    expect(c.miss_reason).toBe("not_checked");
  });

  it("reports n/a, not 0%, when there is nothing to measure", () => {
    const noBrand = scoreCase({ ...gold, items: gold.items.filter((i) => i.synonym_only !== true) }, run);
    expect(noBrand.synonym_only_recall.value).toBeNull();
  });

  it("refuses a run from another case", () => {
    expect(() => scoreCase(gold, { ...run, case_id: "other" })).toThrow();
  });
});

describe("aggregate and report", () => {
  const one = scoreCase(gold, run);
  const two = scoreCase({ ...gold, items: gold.items.slice(0, 2) }, run); // 2 of 2

  it("pools items for micro recall and averages cases for macro recall", () => {
    const a = aggregate([one, two]);
    expect(a.micro_recall).toEqual({ numerator: 4, denominator: 8, value: 0.5 });
    expect(a.macro_recall).toBeCloseTo((2 / 6 + 1) / 2);
  });

  it("will not mix live and simulated runs", () => {
    expect(() =>
      scoreSearchGold([
        { gold, run },
        { gold, run: { ...run, mode: "simulated" } },
      ]),
    ).toThrow(/cannot be scored together/);
  });

  it("labels the mode and explains each number in words", () => {
    const md = renderSearchReport(scoreSearchGold([{ gold, run }]), "Test");
    expect(md).toContain("Mode: **live**");
    expect(md).toContain("Recall, pooled | 33% (2 of 6)");
    expect(md).toContain("the share our search put in front of a screener");
  });
});
