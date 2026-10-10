// Per-query retrieval ceiling and its provenance accounting. EGM-37, ADR-026,
// docs/superpowers/specs/2026-09-22-retrieval-cap-design.md.
//
// The cap is a fixed, logged input — never a model decision — so a candidate set can be
// re-derived from the run's recorded queries alone and the number can be swept against the gold
// set in M2. Both sources are asked for up to `cap` records per query, relevance-ordered.

export const DEFAULT_RETRIEVAL_CAP = 300;

/** EGM_RETRIEVAL_CAP, or the default when unset, malformed, zero or negative — the same rule
 * EGM_BATCH_SIZE follows in llm/provider.ts. */
export function parseRetrievalCap(env: Record<string, string | undefined>): number {
  const raw = env.EGM_RETRIEVAL_CAP;
  if (raw === undefined) return DEFAULT_RETRIEVAL_CAP;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_RETRIEVAL_CAP;
}
