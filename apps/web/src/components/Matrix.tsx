import type { Matrix as MatrixType, MatrixCell, Taxonomy } from "@egm/shared";
import { countBucket, deriveBadges } from "../lib/deriveBadges";

export interface SelectedCell {
  outcome: string;
  design: string;
}

export interface MatrixProps {
  matrix: MatrixType;
  taxonomy: Taxonomy;
  selected: SelectedCell | null;
  onSelect: (cell: MatrixCell) => void;
  /** The drug's full indication set — denominator for the "n/N IND" badge (ADR-013). */
  totalIndications?: number;
}

function findCell(matrix: MatrixType, outcome: string, design: string): MatrixCell | undefined {
  return matrix.cells.find((c) => c.outcome === outcome && c.design === design);
}

function cellLabel(cell: MatrixCell): string {
  if (cell.state === "gap") return "gap";
  if (cell.state === "not_scoreable") return "not scoreable";
  return cell.count === 1 ? "1 study" : `${cell.count} studies`;
}

function stateClassName(cell: MatrixCell): string {
  switch (cell.state) {
    case "evidence":
      return `egm-cell--evidence-${countBucket(cell.count)}`;
    case "partial":
      return `egm-cell--evidence-${countBucket(cell.count)} egm-cell--partial`;
    case "gap":
      return "egm-cell--gap";
    case "not_scoreable":
      return "egm-cell--not-scoreable";
    default:
      return "";
  }
}

/**
 * The gap-first evidence matrix (ADR-001, ADR-009). Renders exactly the rows/columns
 * present on `matrix.outcomes` / `matrix.designs` — never a hardcoded taxonomy list, so
 * a 5-row taxonomy renders 5 rows and an 8-row taxonomy renders 8.
 */
export function Matrix({ matrix, taxonomy, selected, onSelect, totalIndications }: MatrixProps) {
  const outcomeByCode = new Map(taxonomy.outcomes.map((o) => [o.code, o] as const));
  const designByCode = new Map(taxonomy.designs.map((d) => [d.code, d] as const));

  return (
    <table
      className="egm-legibility-scope border-collapse font-sans text-sm w-full"
      role="grid"
      aria-label="Evidence gap matrix"
    >
      <thead>
        <tr>
          <th scope="col" className="text-left p-2 border border-line bg-porcelain sticky left-0 z-10" />
          {matrix.designs.map((designCode) => {
            const design = designByCode.get(designCode);
            return (
              <th
                key={designCode}
                scope="col"
                className="p-2 border border-line bg-porcelain text-left align-bottom"
              >
                <div className="font-mono text-xs tracking-wide text-ink">{designCode}</div>
                <div className="font-sans text-[11px] text-ink/60 font-normal">
                  {design?.label ?? designCode}
                </div>
              </th>
            );
          })}
        </tr>
      </thead>
      <tbody>
        {matrix.outcomes.map((outcomeCode) => {
          const outcome = outcomeByCode.get(outcomeCode);
          const isPayerGapRow = matrix.payer_gap_rows.includes(outcomeCode);
          return (
            <tr key={outcomeCode}>
              <th
                scope="row"
                className="p-2 border border-line bg-porcelain text-left sticky left-0 z-10 align-top"
              >
                <div className="font-mono text-xs tracking-wide text-ink">{outcomeCode}</div>
                <div className="font-sans text-[11px] text-ink/60 font-normal">
                  {outcome?.label ?? outcomeCode}
                </div>
                {isPayerGapRow && (
                  <div className="font-mono text-[10px] text-amber mt-1">PAYER GAP ROW</div>
                )}
              </th>
              {matrix.designs.map((designCode) => {
                const cell = findCell(matrix, outcomeCode, designCode);
                if (cell === undefined) return <td key={designCode} className="egm-cell" />;
                const isSelected = selected?.outcome === outcomeCode && selected?.design === designCode;
                const badges = cell.state === "partial" ? deriveBadges(cell, totalIndications) : [];
                const outcomeLabel = outcome?.label ?? outcomeCode;
                const designLabel = designByCode.get(designCode)?.label ?? designCode;
                const ariaLabel = `${outcomeLabel} by ${designLabel}: ${cellLabel(cell)}`;

                if (cell.state === "not_scoreable") {
                  return (
                    <td key={designCode} className="p-0 border border-line">
                      <button
                        type="button"
                        className="egm-cell egm-cell--not-scoreable w-full h-14 flex items-center justify-center"
                        aria-label={ariaLabel}
                        disabled
                        tabIndex={-1}
                      >
                        <span className="egm-cell--not-scoreable__dot" aria-hidden="true" />
                      </button>
                    </td>
                  );
                }

                return (
                  <td key={designCode} className="p-0 border border-line">
                    <button
                      type="button"
                      className={`egm-cell ${stateClassName(cell)} w-full h-14 flex flex-col items-center justify-center gap-0.5 motion-reduce:transition-none`}
                      aria-label={ariaLabel}
                      aria-selected={isSelected}
                      onClick={() => onSelect(cell)}
                    >
                      {cell.state === "gap" && (
                        <span className="font-mono text-[11px] font-semibold text-amber">GAP</span>
                      )}
                      {cell.state !== "gap" && cell.count > 0 && (
                        <span className="font-mono text-[11px] text-ink">{cell.count}</span>
                      )}
                      {badges.length > 0 && (
                        <span className="flex flex-wrap gap-0.5 justify-center">
                          {badges.map((badge) => (
                            <span
                              key={badge}
                              className="font-mono text-[9px] uppercase tracking-wide text-amber bg-amber-bg/80 px-1 rounded-sm leading-tight"
                            >
                              {badge}
                            </span>
                          ))}
                        </span>
                      )}
                    </button>
                  </td>
                );
              })}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
