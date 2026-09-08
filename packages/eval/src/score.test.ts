/**
 * EGM-14 acceptance criterion: "metrics match hand-computed values." The arithmetic below is
 * worked by hand against the fixture in __fixtures__/scoring.ts (4 gold studies, 4 run
 * studies, an 8-cell 4x2 taxonomy — EFF/SAF/PRO/QOL outcomes x TRIAL/OBS primary designs,
 * plus a REVIEW non-suppressing column). Restating the fixture's shape here so the numbers
 * below are checkable without cross-referencing:
 *
 *   s1 EFF/TRIAL  must_find=true   retrieved, included, classified correctly (adult/US only -> partial coverage)
 *   s2 SAF/OBS    must_find=true   NEVER retrieved
 *   s3 SAF/TRIAL  must_find=false  retrieved, EXCLUDED at screening (bonus study)
 *   s4 EFF/OBS    must_find=true   retrieved, included, MISCLASSIFIED as design REVIEW (and population wrong)
 *   run-extra1    (no gold match)  fills PRO/TRIAL, which gold says is confident_empty -> over-claim
 *
 * Retrieval:
 *   must_find: s1 found, s2 missing, s4 found => 2/3
 *   bonus:     s3 found => 1/1
 *
 * Screening (ground truth = "gold study, should be included"; no negative-labeled examples
 * exist in the gold schema, so precision is vacuously 1 whenever tp>0 — see types.ts):
 *   matched (retrieved) gold studies: s1, s3, s4 = 3
 *   tp = s1 included, s4 included = 2 ; fn = s3 excluded = 1
 *   over_exclusion_rate = 1/3 ; recall = 2/3 ; precision = 1 ; f1 = 2*1*(2/3)/(1+2/3) = 0.8
 *
 * Classification (s3 has no `classification` — excluded studies aren't classified — so only
 * s1 and s4 are scoreable):
 *   design: s1 TRIAL==TRIAL correct, s4 OBS!=REVIEW wrong => 1/2 = 0.5
 *   confusion: { TRIAL: { TRIAL: 1 }, OBS: { REVIEW: 1 } }
 *   outcomes (micro): s1 {EFF}=={EFF}, s4 {EFF}=={EFF} => tp=2, fp=0, fn=0 => P=R=F1=1
 *   population: s1 adult==adult correct, s4 mixed!=adult wrong => 1/2 = 0.5
 *   geography: s1 US==US correct, s4 multinational==multinational correct => 2/2 = 1.0
 *   indication: s1 "IBD"=="IBD", s4 "IBD"=="ibd" (case/trim-insensitive) => 2/2 = 1.0
 *
 * Gap-claim precision (over the 8 primary cells; run-gap cells only, unknown gold cells
 * excluded from the denominator entirely):
 *   run states: EFF/TRIAL=partial(s1) EFF/OBS=gap(s4 moved to REVIEW) SAF/TRIAL=gap(s3 excluded)
 *               SAF/OBS=gap(s2 never retrieved) PRO/TRIAL=evidence(extra1) PRO/OBS=gap QOL/TRIAL=gap QOL/OBS=gap
 *   gold opinion per run-gap cell: EFF/OBS=evidence(s4) SAF/TRIAL=evidence(s3) SAF/OBS=evidence(s2)
 *                                  PRO/OBS=unknown(excluded) QOL/TRIAL=confident_empty QOL/OBS=unknown(excluded)
 *   denominator = 4 (EFF/OBS, SAF/TRIAL, SAF/OBS, QOL/TRIAL) ; numerator = 1 (QOL/TRIAL) => precision = 0.25
 *   false_gaps = 3: EFF/OBS, SAF/TRIAL, SAF/OBS (gold has a study, run calls it a gap)
 *   over_claims = 1: PRO/TRIAL (gold confident_empty, run-extra1 fills it)
 *
 * Partial coverage (goldMatrix, derived purely from gold's own study facets):
 *   EFF/TRIAL: s1 adult+US only => partial      EFF/OBS: s4 mixed+multinational => complete => evidence
 *   SAF/TRIAL: s3 adult+US only => partial      SAF/OBS: s2 pediatric+non-US only => partial
 *   PRO/*, QOL/*: no gold study => gap (not partial)
 *   true-partial gold cells = {EFF/TRIAL, SAF/TRIAL, SAF/OBS} = 3
 *   run states at those 3 cells: EFF/TRIAL=partial(matches) SAF/TRIAL=gap(s3 excluded) SAF/OBS=gap(s2 missing)
 *   reported_as_evidence (dangerous direction) = 0/3 = 0 (none of the 3 came back as run "evidence")
 *   run's own partial cells: only EFF/TRIAL => claim_precision = 1/1 = 1.0 (it does match a true-partial cell)
 */
import { describe, expect, it } from "vitest";
import { scoreRun } from "./score";
import { goldCaseFixture, mapRunFixture, testTaxonomy } from "./__fixtures__/scoring";

const taxonomy = testTaxonomy();
const gold = goldCaseFixture();
const run = mapRunFixture();
const result = scoreRun(run, gold, taxonomy, { pipeline_version: "test-pipeline@1", date: "2026-01-03T00:00:00.000Z" });

describe("provenance fields", () => {
  it("carries pipeline_version, prompt_hashes, taxonomy_version, model_id, date, case_id from the run", () => {
    expect(result.pipeline_version).toBe("test-pipeline@1");
    expect(result.prompt_hashes).toEqual({ classify: "hash-1" });
    expect(result.taxonomy_version).toBe("vEVAL-TEST");
    expect(result.model_id).toBe("test-model");
    expect(result.date).toBe("2026-01-03T00:00:00.000Z");
    expect(result.case_id).toBe("eval-fixture-case");
  });
});

describe("retrieval recall", () => {
  it("must_find: 2 found / 3 total", () => {
    expect(result.retrieval.must_find).toEqual({ numerator: 2, denominator: 3, rate: 2 / 3 });
    expect(result.retrieval.missing_must_find).toEqual(["s2 (SAF/OBS, must-find, NEVER retrieved)"]);
  });

  it("bonus: 1 found / 1 total, scored separately and never as a penalty", () => {
    expect(result.retrieval.bonus).toEqual({ numerator: 1, denominator: 1, rate: 1 });
    expect(result.retrieval.missing_bonus).toEqual([]);
  });
});

describe("screening", () => {
  it("matches 3 gold studies; tp=2, fn=1; over-exclusion rate 1/3", () => {
    expect(result.screening.matched).toBe(3);
    expect(result.screening.tp).toBe(2);
    expect(result.screening.fn).toBe(1);
    expect(result.screening.over_exclusion_rate).toEqual({ numerator: 1, denominator: 3, rate: 1 / 3 });
    expect(result.screening.excluded).toEqual([
      { ref: "s3 (SAF/TRIAL, bonus, retrieved but EXCLUDED at screening)", reason: "duplicate of another record" },
    ]);
  });

  it("recall = 2/3; F1 = 0.8 given the vacuous precision=1 documented in types.ts", () => {
    expect(result.screening.recall).toBeCloseTo(2 / 3, 10);
    expect(result.screening.precision).toBe(1);
    expect(result.screening.f1).toBeCloseTo(0.8, 10);
  });
});

describe("classification", () => {
  it("design accuracy 1/2 with the exact confusion matrix", () => {
    expect(result.classification.design).toEqual({
      correct: 1,
      total: 2,
      accuracy: 0.5,
      confusion: { TRIAL: { TRIAL: 1 }, OBS: { REVIEW: 1 } },
    });
  });

  it("outcome micro-F1 is perfect: both scored studies got EFF right", () => {
    expect(result.classification.outcomes).toEqual({ tp: 2, fp: 0, fn: 0, precision: 1, recall: 1, f1: 1 });
  });

  it("facet accuracy: population 1/2, geography 2/2, indication 2/2 (case/trim-insensitive)", () => {
    expect(result.classification.population).toEqual({ correct: 1, total: 2, accuracy: 0.5 });
    expect(result.classification.geography).toEqual({ correct: 2, total: 2, accuracy: 1 });
    expect(result.classification.indication).toEqual({ correct: 2, total: 2, accuracy: 1 });
  });
});

describe("gap-claim precision (the ship gate)", () => {
  it("unknown gold cells are excluded from the denominator entirely", () => {
    // PRO/OBS and QOL/OBS are both run-gaps with gold status "unknown" and no gold study —
    // neither may appear in any false-gap/over-claim list nor inflate the denominator.
    const cellsInFalseGaps = result.gap_claims.false_gaps.map((c) => `${c.outcome}/${c.design}`);
    const cellsInOverClaims = result.gap_claims.over_claims.map((c) => `${c.outcome}/${c.design}`);
    expect(cellsInFalseGaps).not.toContain("PRO/OBS");
    expect(cellsInFalseGaps).not.toContain("QOL/OBS");
    expect(cellsInOverClaims).not.toContain("PRO/OBS");
    expect(cellsInOverClaims).not.toContain("QOL/OBS");
    expect(result.gap_claims.precision.denominator).toBe(4);
  });

  it("precision = 1 confident_empty hit / 4 opinionated run-gap cells = 0.25", () => {
    expect(result.gap_claims.precision).toEqual({ numerator: 1, denominator: 4, rate: 0.25 });
  });

  it("lists the 3 false gaps: run said gap, gold has a study there", () => {
    const cells = result.gap_claims.false_gaps.map((c) => `${c.outcome}/${c.design}`).sort();
    expect(cells).toEqual(["EFF/OBS", "SAF/OBS", "SAF/TRIAL"]);
  });

  it("lists the 1 over-claim: gold confident_empty, run filled it (naming the offending study)", () => {
    expect(result.gap_claims.over_claims).toHaveLength(1);
    expect(result.gap_claims.over_claims[0]!.outcome).toBe("PRO");
    expect(result.gap_claims.over_claims[0]!.design).toBe("TRIAL");
    expect(result.gap_claims.over_claims[0]!.study_ids).toEqual(["run-extra1"]);
  });
});

describe("partial coverage is its own category", () => {
  it("reports the dangerous direction (true partial reported as full evidence) separately, here 0/3", () => {
    expect(result.partial_coverage.reported_as_evidence).toEqual({ numerator: 0, denominator: 3, rate: 0 });
  });

  it("reports the run's own partial-claim precision, here 1/1", () => {
    expect(result.partial_coverage.claim_precision).toEqual({ numerator: 1, denominator: 1, rate: 1 });
  });
});

describe("misses feed the diff report with a stage of loss", () => {
  it("s2 was never retrieved", () => {
    const m = result.misses.find((x) => x.ref.startsWith("s2"));
    expect(m?.stage).toBe("not_retrieved");
  });

  it("s3 was excluded at screening, with its reason", () => {
    const m = result.misses.find((x) => x.ref.startsWith("s3"));
    expect(m?.stage).toBe("excluded_at_screening");
    expect(m?.reason).toBe("duplicate of another record");
  });

  it("s4 was misclassified, gold vs predicted both present", () => {
    const m = result.misses.find((x) => x.ref.startsWith("s4"));
    expect(m?.stage).toBe("misclassified");
    expect(m?.gold).toEqual({ design: "OBS", outcomes: ["EFF"], population: "mixed", geography: "multinational", indication: "IBD" });
    expect(m?.predicted).toEqual({ design: "REVIEW", outcomes: ["EFF"], population: "adult", geography: "multinational", indication: "ibd" });
  });

  it("s1 is OK — correctly retrieved, included, and classified", () => {
    const m = result.misses.find((x) => x.ref.startsWith("s1"));
    expect(m?.stage).toBe("ok");
  });
});

describe("synthesize has no automatic metric", () => {
  it("leaves a ratings slot, null until an expert rates it", () => {
    expect(result.synthesize).toEqual({ ratings: null });
  });
});
