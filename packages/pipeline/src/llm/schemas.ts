// Zod schemas for the three batch shapes in docs/03-engineering/api-contracts.md
// ("LLM response schemas"). Enum membership for classify is parameterized by the LOADED
// taxonomy (ADR-004) — never a hardcoded list of codes.

import { z } from "zod";
import type { Taxonomy, Population, Geography, ScreenObservations } from "@egm/shared";

// --- Screen batch: {observations:[{id, record_type, human_subjects, drug_role, evidence_type, results}]}
// Observations only, closed enums, no verdict and no free text (prompt-contracts-v2.md). Inclusion
// is decided by the screening sheet (stages/screenSheet.ts), never by the model.

export const RECORD_TYPE_VALUES = ["study", "registration", "notice", "unclear"] as const satisfies readonly ScreenObservations["record_type"][];
export const HUMAN_SUBJECTS_VALUES = ["yes", "no", "unclear"] as const satisfies readonly ScreenObservations["human_subjects"][];
export const DRUG_ROLE_VALUES = [
  "intervention", "comparator", "switched_from", "switched_to", "one_arm_of_many", "class_only", "absent", "unclear",
] as const satisfies readonly ScreenObservations["drug_role"][];
export const EVIDENCE_TYPE_VALUES = [
  "trial_randomized", "trial_nonrandomized", "cohort", "claims", "cross_sectional", "case_series", "case_report",
  "pk_bioequivalence", "review_systematic", "review_narrative", "economic_model", "unclear",
] as const satisfies readonly ScreenObservations["evidence_type"][];
export const RESULTS_VALUES = ["reported", "planned_only", "unclear"] as const satisfies readonly ScreenObservations["results"][];

export const screenObservationItemSchema = z.object({
  id: z.string(),
  record_type: z.enum(RECORD_TYPE_VALUES),
  human_subjects: z.enum(HUMAN_SUBJECTS_VALUES),
  drug_role: z.enum(DRUG_ROLE_VALUES),
  evidence_type: z.enum(EVIDENCE_TYPE_VALUES),
  results: z.enum(RESULTS_VALUES),
});

export type ScreenObservationItem = z.infer<typeof screenObservationItemSchema>;

export function screenBatchSchema() {
  return z.object({
    observations: z.array(screenObservationItemSchema),
  });
}

export type ScreenBatch = z.infer<ReturnType<typeof screenBatchSchema>>;

// --- Classify batch: {classifications:[{id, d, o[], conf?, pop, geo, ind}]} --------------

const POPULATION_VALUES = ["adult", "pediatric", "mixed", "unclear"] as const satisfies readonly Population[];
const GEOGRAPHY_VALUES = ["US", "non-US", "multinational", "unclear"] as const satisfies readonly Geography[];

function nonEmptyCodeList(codes: readonly string[], what: string): [string, ...string[]] {
  if (codes.length === 0) {
    throw new Error(`classifyBatchSchema: loaded taxonomy has no ${what} codes`);
  }
  return [codes[0]!, ...codes.slice(1)];
}

export function classifyBatchSchema(taxonomy: Taxonomy) {
  const designCodes = nonEmptyCodeList(
    taxonomy.designs.map((d) => d.code),
    "design",
  );
  const outcomeCodes = nonEmptyCodeList(
    taxonomy.outcomes.map((o) => o.code),
    "outcome",
  );

  const designEnum = z.enum(designCodes);
  const outcomeEnum = z.enum(outcomeCodes);

  const classificationItemSchema = z.object({
    id: z.string(),
    d: designEnum,
    o: z.array(outcomeEnum).min(1),
    conf: z.number().min(0).max(1).optional(),
    pop: z.enum(POPULATION_VALUES),
    geo: z.enum(GEOGRAPHY_VALUES),
    ind: z.string(),
  });

  return z.object({
    classifications: z.array(classificationItemSchema),
  });
}

export type ClassifyBatch = z.infer<ReturnType<typeof classifyBatchSchema>>;

// --- Synthesize: {gaps:[...]} length exactly equal to the candidate count ---------------
// One narrative per candidate the caller ranked, never a fixed count: a fixed count makes
// invention the only valid output when the matrix holds fewer gaps (prompt-contracts-v2.md).

export const gapNarrativeItemSchema = z.object({
  q: z.string(),
  why: z.string(),
  d: z.string(),
  gap_type: z.enum(["payer", "coverage", "cell"]).optional(),
});

export function synthesizeSchema(candidateCount: number) {
  if (!Number.isInteger(candidateCount) || candidateCount < 1) {
    throw new Error(`synthesizeSchema: candidateCount must be a positive integer (got ${candidateCount}); skip the call at zero`);
  }
  return z.object({
    gaps: z.array(gapNarrativeItemSchema).length(candidateCount),
  });
}

export type SynthesizeBatch = z.infer<ReturnType<typeof synthesizeSchema>>;
