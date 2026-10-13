// Per-run scope and subject helpers (ADR-027, ADR-028). The matrix is a pure function of studies,
// taxonomy and subject, so every renderer — pipeline, web, analyzer, eval — must rebuild a stored
// run with the subject it was built with. `subjectForRun` is the single place that decides that.
import type { TaxonomySubject } from "./taxonomy";
import type { MapRun, RunSubject, ScopedDrugRole } from "./types";

export const SCOPED_DRUG_ROLES = [
  "intervention",
  "comparator",
  "switched_from",
  "switched_to",
  "one_arm_of_many",
] as const satisfies readonly ScopedDrugRole[];

/** Every run before ADR-028 was built with this fixed subject (the M1 placeholder). */
export const LEGACY_RUN_SUBJECT: RunSubject = {
  modality: "biosimilar",
  has_substitutable_alternative: true,
  basis: "legacy: runs recorded before ADR-028 were all built with the fixed biosimilar subject",
};

/** Drops `basis`. Built field by field: absent stays absent (`exactOptionalPropertyTypes`). */
export function toTaxonomySubject(s: RunSubject): TaxonomySubject {
  const out: TaxonomySubject = {};
  if (s.modality !== undefined) out.modality = s.modality;
  if (s.has_substitutable_alternative !== undefined) out.has_substitutable_alternative = s.has_substitutable_alternative;
  return out;
}

export function subjectForRun(run: Pick<MapRun, "taxonomy_subject">): TaxonomySubject {
  return toTaxonomySubject(run.taxonomy_subject ?? LEGACY_RUN_SUBJECT);
}
