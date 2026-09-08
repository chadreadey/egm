// Reliability rule 1: "Budget before you ask." Every batched LLM call sizes max_tokens from
// (records x est. tokens/record) + headroom (default 40%), or shrinks the batch to fit a cap.
// See docs/03-engineering/reliability.md and ADR-003.

export interface BudgetInput {
  records: number;
  estTokensPerRecord: number;
  /** Fractional headroom, e.g. 0.4 for 40%. */
  headroom?: number;
  /** Hard ceiling on max_tokens (e.g. model output limit or a cost cap). */
  cap?: number;
}

/** Sizes max_tokens for a batch of `records`, each estimated at `estTokensPerRecord` tokens,
 * with `headroom` fractional slack on top (default 40%). Clamped to `cap` when provided. */
export function maxTokensFor({ records, estTokensPerRecord, headroom = 0.4, cap }: BudgetInput): number {
  if (records < 0) throw new RangeError("records must be >= 0");
  if (estTokensPerRecord < 0) throw new RangeError("estTokensPerRecord must be >= 0");
  const raw = Math.ceil(records * estTokensPerRecord * (1 + headroom));
  return cap !== undefined ? Math.min(raw, cap) : raw;
}

export interface ShrinkBatchInput {
  records: number;
  estTokensPerRecord: number;
  headroom?: number;
  cap: number;
}

/** Given a record count and per-record estimate, returns the largest batch size (<= records)
 * whose budgeted max_tokens (see maxTokensFor) fits under `cap`. Always returns at least 1
 * (a single record may still exceed the cap; callers must handle that case explicitly — this
 * function never returns 0, which would silently drop the batch). */
export function shrinkBatch({ records, estTokensPerRecord, headroom = 0.4, cap }: ShrinkBatchInput): number {
  if (records <= 0) return 0;
  if (estTokensPerRecord <= 0) return records;
  const perRecordBudget = estTokensPerRecord * (1 + headroom);
  const fits = Math.floor(cap / perRecordBudget);
  return Math.max(1, Math.min(records, fits));
}
