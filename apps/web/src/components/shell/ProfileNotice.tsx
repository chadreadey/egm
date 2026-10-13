import { rowApplies, toTaxonomySubject, type RunSubject, type Taxonomy } from "@egm/shared";

/**
 * Names the taxonomy rows this run omitted and why (ADR-012, ADR-028). An omitted row is not a
 * gap, but a reader who does not know it was omitted cannot tell the difference, so the matrix
 * never drops a row silently. Renders nothing for a run stored before subjects were recorded:
 * those were built with every v1 row.
 */
export function ProfileNotice({ taxonomy, subject, drug }: { taxonomy: Taxonomy; subject: RunSubject | undefined; drug: string }) {
  if (subject === undefined) return null;
  const omitted = taxonomy.outcomes.filter((o) => !rowApplies(o, toTaxonomySubject(subject)));
  if (omitted.length === 0) return null;
  return (
    <p role="note" className="mx-7 my-3 border-l-2 border-line pl-3 font-sans text-xs text-muted">
      Rows omitted for {drug}: {omitted.map((o) => o.label).join(", ")} — {subject.basis}. Taxonomy {taxonomy.version} is
      a {taxonomy.profile} profile; a profile for other drug classes has not been authored yet.
    </p>
  );
}
