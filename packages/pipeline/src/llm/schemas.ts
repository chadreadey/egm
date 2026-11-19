// Zod schemas for the three batch shapes in docs/03-engineering/api-contracts.md
// ("LLM response schemas"). Enum membership for classify is parameterized by the LOADED
// taxonomy (ADR-004) — never a hardcoded list of codes.

import { z } from "zod";
import { DESIGN_OBSERVATION_VALUES, type Taxonomy, type Population, type Geography, type ScreenObservations } from "@egm/shared";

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

export interface ClassifyBatchSchemaOptions {
  /** classify.v2: the model also returns design observations and its own design words, and the
   * design code is derived by the classification sheet (see @egm/shared designSheet.ts). */
  designObservations?: boolean;
}

/** Design-observation keys the v2 prompt asks for, compact as the rest of the classify contract. */
const partialObservationShape = {
  dv: z.string().optional(),
  rand: z.enum(DESIGN_OBSERVATION_VALUES.randomized_allocation).optional(),
  syn: z.enum(DESIGN_OBSERVATION_VALUES.synthesises_published_studies).optional(),
  mod: z.enum(DESIGN_OBSERVATION_VALUES.results_modelled).optional(),
  src: z.enum(DESIGN_OBSERVATION_VALUES.data_source).optional(),
  fu: z.enum(DESIGN_OBSERVATION_VALUES.has_followup).optional(),
};

const designObservationShape = {
  dv: z.string(),
  rand: z.enum(DESIGN_OBSERVATION_VALUES.randomized_allocation),
  syn: z.enum(DESIGN_OBSERVATION_VALUES.synthesises_published_studies),
  mod: z.enum(DESIGN_OBSERVATION_VALUES.results_modelled),
  src: z.enum(DESIGN_OBSERVATION_VALUES.data_source),
  fu: z.enum(DESIGN_OBSERVATION_VALUES.has_followup),
};

export function classifyBatchSchema(taxonomy: Taxonomy, options: ClassifyBatchSchemaOptions = {}) {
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

  const baseItem = z.object({
    id: z.string(),
    d: designEnum,
    o: z.array(outcomeEnum).min(1),
    conf: z.number().min(0).max(1).optional(),
    pop: z.enum(POPULATION_VALUES),
    geo: z.enum(GEOGRAPHY_VALUES),
    ind: z.string(),
  });
  // v2 makes the observation keys REQUIRED on every record: a record missing them cannot be
  // routed through the sheet, so it fails validation (and goes through salvage/needs_review)
  // rather than silently falling back to the model's own code. Typed as the base shape plus
  // optional keys so callers handle v1 and v2 records with one type.
  const classificationItemSchema = (
    options.designObservations === true ? baseItem.extend(designObservationShape) : baseItem.extend(partialObservationShape)
  ) as unknown as ReturnType<typeof baseItem.extend<typeof partialObservationShape>>;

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
