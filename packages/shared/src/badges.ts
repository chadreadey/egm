/**
 * Coverage badges are DERIVED from a cell's coverage facets, never hand-authored
 * (ADR-009, ADR-013). Three facets - population, geography, indication - is the
 * readability ceiling for a cell, so at most three badges come back.
 *
 * A badge says what is MISSING-ish: it appears only when coverage is one-sided.
 * A cell covering both adults and children gets no population badge, because
 * "covered" is the unremarkable case and the badge row exists to carry the caveat.
 */

import type { MatrixCell } from "./types";

export function coverageBadges(cell: MatrixCell, totalIndications?: number): string[] {
  const { adult, pediatric, us, ex_us, indications } = cell.coverage;
  const badges: string[] = [];

  if (adult && !pediatric) badges.push("ADULT");
  else if (pediatric && !adult) badges.push("PEDS");

  if (us && !ex_us) badges.push("US");
  else if (ex_us && !us) badges.push("EX-US");

  if (totalIndications !== undefined && indications.length < totalIndications) {
    badges.push(`${indications.length}/${totalIndications} IND`);
  }

  return badges;
}
