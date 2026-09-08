import type { MapRun, Study } from "@egm/shared";

/** One included, fully classified study — enough for the matrix to render a filled cell. */
export const includedStudy: Study = {
  id: "S-1",
  title: "A randomized trial of drugX after switching",
  source: "PubMed",
  source_tier: "indexed",
  year: 2024,
  screen: { include: true, reason: "Meets PICO." },
  classification: {
    design: "RCT",
    outcomes: ["EFF"],
    population: "adult",
    geography: "US",
    indication: "ulcerative colitis",
  },
  needs_review: false,
};

/** One study parked for human review. */
export const needsReviewStudy: Study = {
  id: "S-2",
  title: "An ambiguous cohort report",
  source: "PubMed",
  source_tier: "indexed",
  year: 2023,
  screen: { include: true, reason: "Included pending review." },
  needs_review: true,
  review_reason: "Low classification confidence — outcome ambiguous between EFF and PER.",
};

export function makeRun(overrides: Partial<MapRun> = {}): MapRun {
  return {
    id: "r1",
    created_at: "2026-08-14T09:00:00Z",
    input: { subjects: ["drugX"] },
    taxonomy_version: "v1",
    model_id: "test-model",
    prompt_hashes: {},
    queries: [{ source: "pubmed", query_string: "drugX AND switch", hit_count: 12, executed_at: "2026-08-14T09:00:01Z" }],
    candidates_count: 2,
    included_count: 1,
    studies: [includedStudy, needsReviewStudy],
    gaps: [],
    research_agenda: [{ study_id: "S-1", quote: "Future studies should assess long-term immunogenicity.", section: "future_research" }],
    status: "done",
    timings: {},
    ...overrides,
  };
}
