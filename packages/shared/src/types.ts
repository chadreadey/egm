/**
 * Core record types. Source of truth: docs/01-architecture/data-model.md.
 * Decision references: ADR-007 (8 rows), ADR-009 (coverage facets), ADR-010 (payer gap),
 * ADR-012 (applies_to), ADR-013 (indication facet, all indications), ADR-015 (analyst_note),
 * ADR-016 (subjects[], research_agenda[]).
 *
 * Codes are strings, not TS enums, on purpose: the taxonomy is versioned data and enum
 * membership is validated against the *loaded* taxonomy at runtime (ADR-004), never a
 * hardcoded list.
 */

export type OutcomeCode = string;
export type DesignCode = string;

export type SourceTier = "indexed" | "trials_registry" | "grey";
export type Population = "adult" | "pediatric" | "mixed" | "unclear";
export type Geography = "US" | "non-US" | "multinational" | "unclear";

/** What the screening model read off one record — closed enums, no verdict, no free text
 * (docs/01-architecture/prompt-contracts-v2.md). `unclear` is the uncertainty channel. */
export interface ScreenObservations {
  record_type: "study" | "registration" | "notice" | "unclear";
  human_subjects: "yes" | "no" | "unclear";
  drug_role:
    | "intervention" | "comparator" | "switched_from" | "switched_to" | "one_arm_of_many"
    | "class_only" | "absent" | "unclear";
  evidence_type:
    | "trial_randomized" | "trial_nonrandomized" | "cohort" | "claims" | "cross_sectional"
    | "case_series" | "case_report" | "pk_bioequivalence" | "review_systematic"
    | "review_narrative" | "economic_model" | "unclear";
  results: "reported" | "planned_only" | "unclear";
}

/** Drug roles a run can be scoped to (ADR-027). `class_only`, `absent` and `unclear` are never a
 * scope: S-03, S-05 and S-07 decide those records whatever the scope says. */
export type ScopedDrugRole = Exclude<ScreenObservations["drug_role"], "class_only" | "absent" | "unclear">;

/** The taxonomy-applicability subject a run was built with (ADR-028), plus the evidence for it.
 * Structurally a `TaxonomySubject` with a `basis`; an absent field means "unknown", which
 * `rowApplies` reads as "does not apply" — never a guess. */
export interface RunSubject {
  modality?: string;
  has_substitutable_alternative?: boolean;
  /** Why this subject was chosen, in words a reviewer can check. Shown in the UI. */
  basis: string;
}

export interface ScreenDecision {
  include: boolean;
  /** <= 120 chars; shown verbatim in the provenance panel. Computed from the sheet row that
   * decided, never written by the model. */
  reason: string;
  /** Screening-sheet row id that produced this decision (e.g. "S-01"). */
  rule?: string;
  /** The observations the decision was derived from. Persisted so a sheet change can re-derive
   * the verdict without another model call. */
  observations?: ScreenObservations;
}

/** What the classification model read off a record about its design (prompt-contracts-v2.md,
 * "Classification"). Closed enums, `unclear` is the uncertainty channel. The design CODE is then
 * derived from these by the classification sheet (designSheet.ts), never chosen by the model —
 * so a "retrospective cohort" built on claims data lands in CLM by rule, not by the model's
 * reading of the word "cohort". */
export interface DesignObservations {
  randomized_allocation: "yes" | "no" | "unclear";
  synthesises_published_studies: "yes" | "no" | "unclear";
  results_modelled: "yes" | "no" | "unclear";
  data_source: "claims_or_pbm" | "registry_or_ehr" | "trial_collected" | "survey" | "published_literature" | "unclear";
  has_followup: "yes" | "no" | "unclear";
}

/** How well the study's own design description fits the assigned code: `exact` (a clean sheet
 * row), `approximate` (a sheet row written for a boundary case), `poor` (no row fit; the model's
 * nearest code was used). */
export type DesignFit = "exact" | "approximate" | "poor";

export interface Classification {
  design: DesignCode;
  /** The study's own words for its design, quoted from the title or abstract (three-field design,
   * with `design` and `design_fit`). Absent on runs classified before the classification sheet. */
  design_verbatim?: string;
  design_fit?: DesignFit;
  /** Classification-sheet row that produced `design` (e.g. "C-04"). */
  design_rule?: string;
  design_observations?: DesignObservations;
  /** The model's own nearest-code pick. Used only when no sheet row fits (C-06), and kept for
   * diagnostics: where it disagrees with `design`, the sheet overrode the model. */
  design_model?: DesignCode;
  /** Non-empty. */
  outcomes: OutcomeCode[];
  confidence?: number;
  population: Population;
  geography: Geography;
  /** Free text; "unclear" permitted and preferred over a guess. */
  indication: string;
}

export interface Study {
  id: string;
  pmid?: string;
  doi?: string;
  nct_id?: string;
  title: string;
  year?: number;
  source: string;
  source_tier: SourceTier;
  abstract?: string;
  /** Full text when available (PMC open access, grey-lit PDF text). Research-agenda mining prefers it over the abstract. */
  full_text?: string;
  url?: string;
  screen?: ScreenDecision;
  classification?: Classification;
  /** Conference abstract superseded by a later full paper — count once in the matrix. */
  supersedes?: string;
  needs_review: boolean;
  /** Why it was flagged — low confidence, inapplicable row, quarantined batch. Shown in the needs_review tray. */
  review_reason?: string;
}

export interface ExecutedQuery {
  source: string;
  query_string: string;
  /** Records the source reported as matching the query. */
  hit_count: number;
  /** Records actually pulled into the run (EGM-37). Absent on runs recorded before the retrieval
   * cap existed; a renderer treats absent as unknown, never as 0. Whether the query was capped,
   * and how many matched records went unread, are derived by `retrievalCoverage` — deliberately
   * not stored. */
  fetched_count?: number;
  /** Per-query retrieval ceiling in force (EGM-37, ADR-026). Absent on pre-cap runs. */
  cap?: number;
  /** ISO-8601. */
  executed_at: string;
}

export interface GapNarrative {
  q: string;
  why: string;
  /** Proposed design, constrained to free public data (ADR-015). */
  d: string;
  /** Row-level payer gap when the claims cell is empty (ADR-010). */
  gap_type?: "payer" | "coverage" | "cell";
}

/** An attributed lead mined from a review's future-research prose (EGM-31, ADR-016). Never a derived gap. */
export interface ResearchAgendaItem {
  study_id: string;
  /** Verbatim — never paraphrased. */
  quote: string;
  section?: "future_research" | "limitations" | "other";
}

export type RunStatus =
  | "queued" | "retrieving" | "screening" | "classifying" | "synthesizing"
  | "done" | "partial" | "failed";

export interface MapRunInput {
  /** Plural from day one (ADR-016 / EGM-32). M1 populates exactly one. */
  subjects: string[];
  /** Capped at 200 chars in the UI; never patient information. */
  context?: string;
  /** Free text; default assumes free public data only (ADR-015). */
  analyst_note?: string;
  /** Restrict the map to records where the drug plays one of these roles (ADR-027). Absent or
   * empty means every role. Enforced by screening-sheet row S-08 after the model call, so a
   * scope change never invalidates cached observations. */
  drug_roles?: ScopedDrugRole[];
}

/** Reliability rule 6: errors name their class. Guessed causes in copy are banned (FM-7). */
export type ErrorClass =
  | "parse_error" | "validation_error" | "rate_limit" | "upstream_5xx" | "timeout" | "circuit_open"
  | "config" /* provider rejected the request itself: bad model name, bad key, missing setting */
  | "unknown";

export interface MapRun {
  id: string;
  /** ISO-8601. */
  created_at: string;
  input: MapRunInput;
  taxonomy_version: string;
  /** Pinned per eval-framework.md; git describe or package version. Optional until the API sets it, then required. */
  pipeline_version?: string;
  model_id: string;
  prompt_hashes: Record<string, string>;
  /** Which model actually produced each stage's output, when stages were routed to different
   * models (ADR-024: provider per stage is measured, not assumed). `model_id` above stays the
   * model the run was launched with; this says what really ran, per stage. Absent on a run where
   * every stage used the same model. */
  model_ids?: Record<string, string>;
  /** The subject this run's rows were judged against (ADR-028). Absent on runs recorded before
   * it existed; those were all built with the fixed biosimilar subject — see `subjectForRun`. */
  taxonomy_subject?: RunSubject;
  queries: ExecutedQuery[];
  candidates_count: number;
  included_count: number;
  studies: Study[];
  gaps: GapNarrative[];
  research_agenda: ResearchAgendaItem[];
  status: RunStatus;
  timings: Record<string, number>;
  error?: { class: ErrorClass; message: string };
  /** One entry per LLM batch that failed validation twice and was quarantined (ADR-003). Never silently dropped. */
  quarantined_batches?: Array<{ stage: string; class: ErrorClass; message: string; prompt_hash: string; record_ids: string[] }>;
}

// ---------------------------------------------------------------------------
// Taxonomy (mirrors taxonomy/taxonomy_v1.json)
// ---------------------------------------------------------------------------

export type AppliesTo =
  | "all"
  | { modality?: string[]; has_substitutable_alternative?: boolean; comment?: string };

export interface TaxonomyOutcome {
  code: OutcomeCode;
  label: string;
  definition: string;
  examples?: string[];
  boundary?: string;
  /** PubMed clause for this row's retrieval query (ADR-029), e.g. `"Quality of Life"[MeSH] OR
   * "patient-reported"[tiab]`. Absent → the label is searched as a quoted phrase. Domain-owned. */
  search_terms?: string;
  applies_to: AppliesTo;
  mutually_exclusive_with?: OutcomeCode;
}

export interface TaxonomyDesign {
  code: DesignCode;
  label: string;
  definition: string;
  boundary?: string;
  primary_evidence: boolean;
  suppresses_gap?: boolean;
  payer_relevant?: boolean;
  /** Column holds evidence syntheses (systematic reviews / meta-analyses). Drives the UI's
   * "synthesis gap" badge (EGM-33). Never true on a primary-evidence column. */
  synthesis?: boolean;
}

export interface Taxonomy {
  version: string;
  profile: string;
  outcomes: TaxonomyOutcome[];
  designs: TaxonomyDesign[];
  gap_rules: {
    primary_evidence_columns: DesignCode[];
    non_suppressing_columns: DesignCode[];
  };
}

// ---------------------------------------------------------------------------
// Matrix — derived, never stored (data-model.md "Matrix as a pure function")
// ---------------------------------------------------------------------------

export interface CellCoverage {
  adult: boolean;
  pediatric: boolean;
  us: boolean;
  ex_us: boolean;
  indications: string[];
}

export type CellState = "evidence" | "partial" | "gap" | "not_scoreable";

export interface MatrixCell {
  outcome: OutcomeCode;
  design: DesignCode;
  count: number;
  study_ids: string[];
  state: CellState;
  coverage: CellCoverage;
  flags: Array<"partial_coverage" | "payer_gap" | "trial_in_progress" | "grey_only">;
}

export interface Matrix {
  taxonomy_version: string;
  /** Rows actually rendered — inapplicable rows are absent, not empty (ADR-012). */
  outcomes: OutcomeCode[];
  designs: DesignCode[];
  cells: MatrixCell[];
  /** Applicable outcome rows whose cell in any `payer_relevant` design is empty (ADR-010). v1 marks only CLM; never hardcode the code. */
  payer_gap_rows: OutcomeCode[];
}

// ---------------------------------------------------------------------------
// Gold case (docs/02-evaluation/gold-set-schema.md)
// ---------------------------------------------------------------------------

export interface GoldStudy {
  ref: string;
  pmid?: string;
  doi?: string;
  nct_id?: string;
  year?: number;
  design: DesignCode;
  outcomes: OutcomeCode[];
  population: Population;
  geography: Geography;
  indication: string;
  must_find: boolean;
  synonym_only: boolean;
  source_tier: SourceTier;
  notes?: string;
  /** Exact title. Used to match a run record only when the study carries no identifier at all
   * (conference abstracts with no PMID, DOI or NCT id) — see score.ts. */
  title?: string;
  /** The study's own words for its design, and how well the gold `design` code fits them. */
  design_verbatim?: string;
  design_fit?: DesignFit;
}

export interface GoldGap {
  outcome: OutcomeCode;
  design: DesignCode;
  status: "confident_empty" | "unknown";
  notes?: string;
}

export interface GoldCase {
  case_id: string;
  drug: string;
  indication_scope: "all" | string[];
  taxonomy_version: string;
  labeled_by: string;
  /** ISO-8601 date. */
  labeled_at: string;
  studies: GoldStudy[];
  true_gaps: GoldGap[];
  notes?: string;
}
