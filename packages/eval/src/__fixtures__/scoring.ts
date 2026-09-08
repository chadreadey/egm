/**
 * The hand-computed fixture for score.test.ts. See that file's header comment for the full
 * arithmetic; this module only builds the objects.
 */

import { readFileSync } from "node:fs";
import { loadTaxonomy, type GoldCase, type MapRun, type Study, type Taxonomy } from "@egm/shared";

export function testTaxonomy(): Taxonomy {
  const url = new URL("./taxonomy.json", import.meta.url);
  return loadTaxonomy(JSON.parse(readFileSync(url, "utf8")) as unknown);
}

export function goldCaseFixture(): GoldCase {
  return {
    case_id: "eval-fixture-case",
    drug: "testolimumab",
    indication_scope: "all",
    taxonomy_version: "vEVAL-TEST",
    labeled_by: "test",
    labeled_at: "2026-01-01",
    studies: [
      {
        ref: "s1 (EFF/TRIAL, must-find, matched+included+correct)",
        pmid: "P1",
        design: "TRIAL",
        outcomes: ["EFF"],
        population: "adult",
        geography: "US",
        indication: "IBD",
        must_find: true,
        synonym_only: false,
        source_tier: "indexed",
      },
      {
        ref: "s2 (SAF/OBS, must-find, NEVER retrieved)",
        pmid: "P2",
        design: "OBS",
        outcomes: ["SAF"],
        population: "pediatric",
        geography: "non-US",
        indication: "IBD",
        must_find: true,
        synonym_only: false,
        source_tier: "indexed",
      },
      {
        ref: "s3 (SAF/TRIAL, bonus, retrieved but EXCLUDED at screening)",
        doi: "10.1/x",
        design: "TRIAL",
        outcomes: ["SAF"],
        population: "adult",
        geography: "US",
        indication: "IBD",
        must_find: false,
        synonym_only: true,
        source_tier: "grey",
      },
      {
        ref: "s4 (EFF/OBS, must-find, retrieved+included but MISCLASSIFIED to REVIEW)",
        nct_id: "NCT001",
        design: "OBS",
        outcomes: ["EFF"],
        population: "mixed",
        geography: "multinational",
        indication: "IBD",
        must_find: true,
        synonym_only: false,
        source_tier: "trials_registry",
      },
    ],
    true_gaps: [
      { outcome: "EFF", design: "TRIAL", status: "unknown" },
      { outcome: "EFF", design: "OBS", status: "unknown" },
      { outcome: "SAF", design: "TRIAL", status: "unknown" },
      { outcome: "SAF", design: "OBS", status: "unknown" },
      { outcome: "PRO", design: "TRIAL", status: "confident_empty", notes: "over-claim test cell" },
      { outcome: "PRO", design: "OBS", status: "unknown" },
      { outcome: "QOL", design: "TRIAL", status: "confident_empty", notes: "true-positive gap test cell" },
      { outcome: "QOL", design: "OBS", status: "unknown" },
    ],
  };
}

export function mapRunFixture(): MapRun {
  const studies: Study[] = [
    {
      id: "run-s1",
      pmid: "P1",
      title: "s1",
      source: "test",
      source_tier: "indexed",
      screen: { include: true, reason: "on-topic" },
      needs_review: false,
      classification: { design: "TRIAL", outcomes: ["EFF"], population: "adult", geography: "US", indication: "IBD" },
    },
    // s2 (pmid P2) never appears — retrieval miss.
    {
      id: "run-s3",
      doi: "10.1/x",
      title: "s3",
      source: "test",
      source_tier: "grey",
      screen: { include: false, reason: "duplicate of another record" },
      needs_review: false,
      // Excluded studies are not classified by the real pipeline.
    },
    {
      id: "run-s4",
      nct_id: "NCT001",
      title: "s4",
      source: "test",
      source_tier: "trials_registry",
      screen: { include: true, reason: "on-topic" },
      needs_review: false,
      // Misclassified: design should have been OBS; outcomes and geography correct;
      // population deliberately wrong too (mixed -> adult) to exercise facet accuracy < 1.
      classification: { design: "REVIEW", outcomes: ["EFF"], population: "adult", geography: "multinational", indication: "ibd" },
    },
    {
      id: "run-extra1",
      title: "extra1 (no gold match; over-claims PRO/TRIAL)",
      source: "test",
      source_tier: "indexed",
      screen: { include: true, reason: "on-topic" },
      needs_review: false,
      classification: { design: "TRIAL", outcomes: ["PRO"], population: "mixed", geography: "multinational", indication: "IBD" },
    },
  ];

  return {
    id: "run-1",
    created_at: "2026-01-02T00:00:00.000Z",
    input: { subjects: ["testolimumab"] },
    taxonomy_version: "vEVAL-TEST",
    model_id: "test-model",
    prompt_hashes: { classify: "hash-1" },
    queries: [],
    candidates_count: 4,
    included_count: 3,
    studies,
    gaps: [],
    research_agenda: [],
    status: "done",
    timings: {},
  };
}
