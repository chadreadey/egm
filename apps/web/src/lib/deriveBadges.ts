/**
 * Local, independent re-derivation of coverage badges for a matrix cell.
 *
 * A sibling unit is concurrently implementing `coverageBadges()` in
 * `@egm/shared` — this file intentionally does NOT import it. Components in
 * this app take a fully-built `Matrix` as a prop and derive badge text
 * themselves, so this unit has no dependency on the other unit's shared-package
 * work landing, or on its exact shape, before it can be tested end to end.
 *
 * Rule (mirrors docs/01-architecture/frontend.md + ADR-009/ADR-013), max 3 badges:
 *  - "ADULT" when adult && !pediatric
 *  - "PEDS" when pediatric && !adult
 *  - "US" when us && !ex_us
 *  - "EX-US" when ex_us && !us
 *  - "n/N IND" when the total indication count for the drug is known and fewer are covered
 */
import type { MatrixCell } from "@egm/shared";

export function deriveBadges(cell: MatrixCell, totalIndications?: number): string[] {
  const { adult, pediatric, us, ex_us, indications } = cell.coverage;
  const badges: string[] = [];

  if (adult && !pediatric) badges.push("ADULT");
  else if (pediatric && !adult) badges.push("PEDS");

  if (us && !ex_us) badges.push("US");
  else if (ex_us && !us) badges.push("EX-US");

  if (totalIndications !== undefined && indications.length < totalIndications) {
    badges.push(`${indications.length}/${totalIndications} IND`);
  }

  return badges.slice(0, 3);
}

/** Which of the four count buckets a filled cell falls into (evidence teal-alpha scale). */
export type CountBucket = "1" | "2-3" | "4-7" | "8+";

export function countBucket(count: number): CountBucket {
  if (count <= 1) return "1";
  if (count <= 3) return "2-3";
  if (count <= 7) return "4-7";
  return "8+";
}
