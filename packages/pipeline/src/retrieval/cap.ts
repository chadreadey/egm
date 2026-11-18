// Per-query retrieval ceiling and its provenance accounting. EGM-37, ADR-026,
// docs/superpowers/specs/2026-09-22-retrieval-cap-design.md.
//
// The cap is a fixed, logged input — never a model decision — so a candidate set can be
// re-derived from the run's recorded queries alone and the number can be swept against the gold
// set. Both sources are asked for up to `cap` records per query, relevance-ordered.
//
// ADR-031: the default is the E-utilities ceiling, not a budget. The original 300 (ADR-026) was a
// guess pending EGM-39; the search gold set (eval/search, 2026-11-18) showed it dropped 30 of the
// 68 gold studies the queries already matched, the single largest recoverable loss. 10,000 is
// where esearch itself stops (ESEARCH_RETMAX_MAX in pubmed.ts), so a query is now "capped" only
// when PubMed cannot return more, and the provenance panel still says so. Screening cost now
// scales with the real match count; EGM_RETRIEVAL_CAP remains the knob for a smaller run.

export const DEFAULT_RETRIEVAL_CAP = 10_000;

/** EGM_RETRIEVAL_CAP, or the default when unset, malformed, zero or negative — the same rule
 * EGM_BATCH_SIZE follows in llm/provider.ts. */
export function parseRetrievalCap(env: Record<string, string | undefined>): number {
  const raw = env.EGM_RETRIEVAL_CAP;
  if (raw === undefined) return DEFAULT_RETRIEVAL_CAP;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_RETRIEVAL_CAP;
}
