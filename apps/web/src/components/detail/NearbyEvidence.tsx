import type { Matrix, MatrixCell, Taxonomy } from "@egm/shared";
import { isPrimaryEvidence } from "@egm/shared";

export interface NearbyEvidenceProps {
  cell: MatrixCell;
  matrix: Matrix;
  taxonomy: Taxonomy;
  onSelectCell: (cell: MatrixCell) => void;
}

export function NearbyEvidence({ cell, matrix, taxonomy, onSelectCell }: NearbyEvidenceProps) {
  const siblings = matrix.cells.filter(
    (c) => c.outcome === cell.outcome && c.design !== cell.design && isPrimaryEvidence(taxonomy, c.design),
  );
  if (siblings.length === 0) return null;
  return (
    <section aria-labelledby="detail-nearby" className="mb-4">
      <h3 id="detail-nearby" className="font-sans text-[10px] uppercase tracking-[.08em] text-muted font-semibold mb-1">Nearby evidence in this row</h3>
      <div className="flex flex-wrap gap-1.5">
        {siblings.map((c) => (
          <button
            key={c.design}
            type="button"
            onClick={() => onSelectCell(c)}
            className="font-mono text-[11px] border border-line rounded px-2 py-0.5 text-ink-2 hover:bg-sel"
          >
            {`${c.design} · ${c.count > 0 ? c.count : "gap"}`}
          </button>
        ))}
      </div>
    </section>
  );
}
