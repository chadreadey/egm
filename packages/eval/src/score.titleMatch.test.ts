import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { GoldCase, MapRun } from "@egm/shared";
import { defaultTaxonomy } from "./ingest";
import { scoreRun } from "./score";

const caseDir = new URL("../../../eval/cases/ustekinumab-v0/", import.meta.url);
const read = <T>(name: string): T => JSON.parse(readFileSync(new URL(name, caseDir), "utf8")) as T;
const gold = read<GoldCase>("gold.json");

describe("identifier-less gold rows (conference abstracts) match on exact title", () => {
  it("a poster with no PMID, DOI or NCT id is found by title, and only when it has no identifier", () => {
    const run = read<MapRun>("runs/expanded.mapRun.json");
    const result = scoreRun(run, gold, defaultTaxonomy());
    expect(result.retrieval.missing_bonus).not.toContain("Elms C et al. ECCO 2026 poster P0974");
  });
});

describe("the standalone simulated runs re-score identically under the repo scorer", () => {
  // These runs are SIMULATED retrieval with a title-keyword classifier (see the case README).
  // The point is that the port of the gold case and scorer reproduces the standalone numbers.
  it("baseline_naive: 2 of 5 scored gap claims true (40%)", () => {
    const r = scoreRun(read<MapRun>("runs/baseline_naive.mapRun.json"), gold, defaultTaxonomy());
    expect(r.gap_claims.precision).toMatchObject({ numerator: 2, denominator: 5 });
    expect(r.gap_claims.false_gaps.map((f) => `${f.outcome}|${f.design}`).sort()).toEqual(["HCRU|CLM", "PRO|COH", "SWB|COH"]);
  });
  it("expanded: 2 of 4 (50%)", () => {
    const r = scoreRun(read<MapRun>("runs/expanded.mapRun.json"), gold, defaultTaxonomy());
    expect(r.gap_claims.precision).toMatchObject({ numerator: 2, denominator: 4 });
    expect(r.gap_claims.false_gaps.map((f) => `${f.outcome}|${f.design}`).sort()).toEqual(["HCRU|CLM", "PRO|COH"]);
  });
});
