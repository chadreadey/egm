// How much of what a query matched actually entered the run (EGM-37, ADR-026).
//
// A run can hold fewer records than the source matched for two unrelated reasons, and they are
// reported separately because the remedy differs and a wrong named cause misdirects the reader
// (FM-7): raising the cap fixes `capped`; it does nothing for `unread`.
import type { ExecutedQuery } from "./types";

export interface RetrievalCoverage {
  /** The source matched more records than the per-query ceiling. */
  capped: boolean;
  /** Records inside the ceiling that the source matched but the run could not read into a
   * Study — e.g. a record type the parser does not handle. */
  unread: number;
}

/** A run recorded before `fetched_count` existed is unknown, reported as neither: unknown is
 * not zero, and it is not a cap. */
export function retrievalCoverage(q: ExecutedQuery): RetrievalCoverage {
  if (q.fetched_count === undefined) return { capped: false, unread: 0 };
  const capped = q.cap !== undefined && q.hit_count > q.cap;
  const reachable = q.cap !== undefined ? Math.min(q.hit_count, q.cap) : q.hit_count;
  return { capped, unread: Math.max(0, reachable - q.fetched_count) };
}

/** A whole run's retrieval shortfall, for the evidence base every absence claim is scoped to.
 * Capped and unread stay separate counts for the same reason they do per query (FM-7). */
export interface RetrievalShortfall {
  /** Queries whose source matched more records than the per-query cap. */
  capped_queries: number;
  /** Matched records past the cap, summed over capped queries. Queries overlap, so this is an
   * upper bound on distinct records, and is worded as one wherever it is shown. */
  beyond_cap_count: number;
  /** Matched records inside the cap that could not be read into a Study. */
  unread_count: number;
}

/** Undefined when any query predates `fetched_count` (or there are none): an unknown shortfall
 * is not a zero one. */
export function summarizeRetrieval(queries: readonly ExecutedQuery[]): RetrievalShortfall | undefined {
  if (queries.length === 0) return undefined;
  const out: RetrievalShortfall = { capped_queries: 0, beyond_cap_count: 0, unread_count: 0 };
  for (const q of queries) {
    if (q.fetched_count === undefined) return undefined;
    const { capped, unread } = retrievalCoverage(q);
    if (capped) {
      out.capped_queries += 1;
      out.beyond_cap_count += q.hit_count - (q.cap ?? q.hit_count);
    }
    out.unread_count += unread;
  }
  return out;
}
