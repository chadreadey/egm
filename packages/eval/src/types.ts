/**
 * @egm/eval's own result type. NOT part of @egm/shared yet — this package must not modify
 * packages/shared/src/types.ts, so `EvalResult` lives here for now. See the unit's final
 * report for the proposed shape to fold into shared (it is this interface, verbatim).
 *
 * Governing docs: docs/02-evaluation/eval-framework.md, docs/02-evaluation/gold-set-schema.md,
 * docs/05-process/decision-log.md ADR-011 (0.95 gate, raw counts always), ADR-009
 * (partial coverage is its own category), ADR-018 (variance harness bypasses the LLM cache).
 */

import type { DesignCode, Geography, OutcomeCode, Population } from "@egm/shared";

/** A ratio reported honestly per ADR-011: never a bare percentage, always with its counts. */
export interface CountedRate {
  numerator: number;
  denominator: number;
  /** `null` when denominator is 0 — an undefined rate, never coerced to 0 or 1. */
  rate: number | null;
}

export interface RetrievalMetrics {
  must_find: CountedRate;
  /** `must_find: false` studies — bonus recall, never a penalty when missed. */
  bonus: CountedRate;
  /** Gold studies (their `ref`) not matched to any study in the run, split by must_find. */
  missing_must_find: string[];
  missing_bonus: string[];
}

/**
 * Screening ground truth exists only for gold-matched studies (every gold study is, by
 * construction, one that should be included) — the gold schema carries no negative-labeled
 * studies. Precision is therefore vacuous (1, or undefined at 0 TP) within this population;
 * `over_exclusion_rate` (ADR/eval-framework's own separate figure) is the metric that
 * actually moves. See the unit report's "doc ambiguities" section.
 */
export interface ScreeningMetrics {
  matched: number;
  tp: number;
  fn: number;
  precision: number | null;
  recall: number | null;
  f1: number | null;
  over_exclusion_rate: CountedRate;
  excluded: Array<{ ref: string; reason: string }>;
}

export interface DesignClassificationMetrics {
  correct: number;
  total: number;
  accuracy: number | null;
  /** confusion[goldDesign][predictedDesign] = count. */
  confusion: Record<string, Record<string, number>>;
}

export interface OutcomeClassificationMetrics {
  tp: number;
  fp: number;
  fn: number;
  precision: number | null;
  recall: number | null;
  f1: number | null;
}

export interface FacetAccuracy {
  correct: number;
  total: number;
  accuracy: number | null;
}

export interface ClassificationMetrics {
  design: DesignClassificationMetrics;
  outcomes: OutcomeClassificationMetrics;
  population: FacetAccuracy;
  geography: FacetAccuracy;
  indication: FacetAccuracy;
}

export interface GapCellRef {
  outcome: OutcomeCode;
  design: DesignCode;
  study_ids: string[];
}

/** The ship-gate metric (ADR-011, >= 0.95). `unknown` gold cells are excluded entirely. */
export interface GapClaimMetrics {
  precision: CountedRate;
  /** run says gap, gold has a study occupying that cell. */
  false_gaps: GapCellRef[];
  /** gold says confident_empty, the run filled the cell — over-claim / misclassification. */
  over_claims: GapCellRef[];
}

export interface PartialCoverageMetrics {
  /** Precision of the run's own `partial` claims against gold-derived coverage. */
  claim_precision: CountedRate;
  /** The dangerous direction: a gold-partial cell the run reported as full `evidence`. */
  reported_as_evidence: CountedRate;
}

export type MissStage = "not_retrieved" | "excluded_at_screening" | "misclassified" | "ok";

export interface StudyMiss {
  ref: string;
  identifiers: { pmid?: string; doi?: string; nct_id?: string };
  must_find: boolean;
  stage: MissStage;
  reason?: string;
  gold: { design: DesignCode; outcomes: OutcomeCode[]; population: Population; geography: Geography; indication: string };
  predicted?: { design: DesignCode; outcomes: OutcomeCode[]; population: Population; geography: Geography; indication: string };
}

export interface EvalResult {
  pipeline_version: string;
  prompt_hashes: Record<string, string>;
  taxonomy_version: string;
  model_id: string;
  /** ISO-8601. When this eval run was scored — not the MapRun's `created_at`. */
  date: string;
  case_id: string;

  retrieval: RetrievalMetrics;
  screening: ScreeningMetrics;
  classification: ClassificationMetrics;
  gap_claims: GapClaimMetrics;
  partial_coverage: PartialCoverageMetrics;
  /** No automatic metric — expert-rated (1-5) per docs/02-evaluation/eval-framework.md. */
  synthesize: { ratings: number[] | null };

  misses: StudyMiss[];
}
