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
