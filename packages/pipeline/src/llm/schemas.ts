// Zod schemas for the three batch shapes in docs/03-engineering/api-contracts.md
// ("LLM response schemas"). Enum membership for classify is parameterized by the LOADED
// taxonomy (ADR-004) — never a hardcoded list of codes.

import { z } from "zod";
import type { Taxonomy, Population, Geography } from "@egm/shared";

// --- Screen batch: {decisions:[{id, include, reason<=120}]} -----------------------------

export const screenDecisionItemSchema = z.object({
  id: z.string(),
  include: z.boolean(),
  reason: z.string().max(120),
});

export type ScreenDecisionItem = z.infer<typeof screenDecisionItemSchema>;

export function screenBatchSchema() {
  return z.object({
    decisions: z.array(screenDecisionItemSchema),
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

// --- Synthesize: {gaps:[...]} length exactly 3 -------------------------------------------

export const gapNarrativeItemSchema = z.object({
  q: z.string(),
  why: z.string(),
  d: z.string(),
  gap_type: z.enum(["payer", "coverage", "cell"]).optional(),
});

export function synthesizeSchema() {
  return z.object({
    gaps: z.array(gapNarrativeItemSchema).length(3),
  });
}

export type SynthesizeBatch = z.infer<ReturnType<typeof synthesizeSchema>>;
