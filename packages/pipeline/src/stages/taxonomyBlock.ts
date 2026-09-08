// Renders the taxonomy block injected verbatim into the classify prompt (ADR-004: definitions
// are domain data, never paraphrased in the prompt template). Only rows applicable to the run's
// subject are included (ADR-012) — an inapplicable row rendered into the prompt would let the
// model classify studies into a row the matrix will never show, silently wasting its judgment
// and, worse, risking a record that "belongs" nowhere once the matrix suppresses that row.

import { applicableOutcomes, type Taxonomy, type TaxonomyDesign, type TaxonomyOutcome } from "@egm/shared";
import type { TaxonomySubject } from "@egm/shared";

function renderOutcome(o: TaxonomyOutcome): string {
  const lines = [`- ${o.code} — ${o.label}: ${o.definition}`];
  if (o.boundary !== undefined) lines.push(`  Boundary: ${o.boundary}`);
  if (o.examples !== undefined && o.examples.length > 0) lines.push(`  Examples: ${o.examples.join("; ")}`);
  return lines.join("\n");
}

function renderDesign(d: TaxonomyDesign): string {
  const lines = [`- ${d.code} — ${d.label}: ${d.definition}`];
  if (d.boundary !== undefined) lines.push(`  Boundary: ${d.boundary}`);
  return lines.join("\n");
}

/**
 * Renders the outcome-row and design-column definitions for `taxonomy`, restricted to the
 * outcome rows applicable to `subject` (ADR-012), for injection into the classify prompt's
 * `{{taxonomy_block}}` placeholder. Design columns are never subject-filtered — only outcome
 * rows carry an `applies_to` rule.
 */
export function renderTaxonomyBlock(taxonomy: Taxonomy, subject: TaxonomySubject): string {
  const rows = applicableOutcomes(taxonomy, subject);

  return [
    `Taxonomy ${taxonomy.version} (${taxonomy.profile})`,
    "",
    "OUTCOME ROWS (use exactly these codes for `o`):",
    ...rows.map(renderOutcome),
    "",
    "DESIGN COLUMNS (use exactly one of these codes for `d`):",
    ...taxonomy.designs.map(renderDesign),
  ].join("\n");
}
