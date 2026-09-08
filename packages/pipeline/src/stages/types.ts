// Shared shapes across the LLM stages.

import type { ErrorClass } from "@egm/shared";

/** One entry per LLM batch quarantined after failing validation twice (ADR-003). Shape mirrors
 * `MapRun.quarantined_batches` in @egm/shared/types.ts. */
export interface QuarantinedBatch {
  stage: string;
  class: ErrorClass;
  message: string;
  prompt_hash: string;
  record_ids: string[];
}
