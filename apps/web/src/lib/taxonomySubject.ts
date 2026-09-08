import type { TaxonomySubject } from "@egm/shared";

/**
 * Duplicate of `M1_TAXONOMY_SUBJECT` in packages/pipeline/src/orchestrator/runPipeline.ts.
 * Not imported from `@egm/pipeline` — that package is not (and per this unit's brief,
 * should not become) a web dependency; it pulls in the Anthropic SDK and every retrieval/
 * LLM stage, none of which belong in a browser bundle. This is every run's fixed subject
 * for M1 (see that module's comment for the full rationale): real modality lookup is a
 * later ticket, so `buildMatrix` here uses the exact same hardcoded subject the API used
 * to build `run.studies` in the first place.
 */
export const M1_TAXONOMY_SUBJECT: TaxonomySubject = {
  modality: "biosimilar",
  has_substitutable_alternative: true,
};
