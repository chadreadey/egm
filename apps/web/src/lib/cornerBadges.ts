import type { Matrix, MatrixCell, Taxonomy } from "@egm/shared";
import { isPrimaryEvidence, synthesisColumns } from "@egm/shared";

export type CornerBadgeKey = "synthesis_gap" | "trial_in_progress" | "grey_only";
export interface CornerBadge { key: CornerBadgeKey; glyph: "S" | "T" | "G"; label: string }

export const CORNER_BADGE_LABELS: Record<CornerBadgeKey, string> = {
  synthesis_gap: "Synthesis gap: primary studies exist but no systematic review covers this row",
  trial_in_progress: "Trial in progress: registered, no results yet",
  grey_only: "Grey literature only",
};

export function rowHasSynthesis(matrix: Matrix, taxonomy: Taxonomy, outcome: string): boolean {
  const cols = new Set(synthesisColumns(taxonomy));
  return matrix.cells.some((c) => c.outcome === outcome && cols.has(c.design) && c.count > 0);
}

export function cornerBadges(cell: MatrixCell, matrix: Matrix, taxonomy: Taxonomy): CornerBadge[] {
  const out: CornerBadge[] = [];
  if (
    isPrimaryEvidence(taxonomy, cell.design) &&
    cell.count > 0 &&
    (cell.state === "evidence" || cell.state === "partial") &&
    !rowHasSynthesis(matrix, taxonomy, cell.outcome)
  ) {
    out.push({ key: "synthesis_gap", glyph: "S", label: CORNER_BADGE_LABELS.synthesis_gap });
  }
  if (cell.flags.includes("trial_in_progress")) out.push({ key: "trial_in_progress", glyph: "T", label: CORNER_BADGE_LABELS.trial_in_progress });
  if (cell.flags.includes("grey_only")) out.push({ key: "grey_only", glyph: "G", label: CORNER_BADGE_LABELS.grey_only });
  return out;
}
