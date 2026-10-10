import * as Tooltip from "@radix-ui/react-tooltip";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { Matrix as MatrixType, MatrixCell, Taxonomy } from "@egm/shared";
import { countBucket, deriveBadges } from "../lib/deriveBadges";
import { adjacentGap, cellAt, moveFocus, posOf, type CellPos, type NavKey } from "../lib/gridNav";
import { cornerBadges } from "../lib/cornerBadges";

const NAV_KEYS = new Set<NavKey>(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"]);

export interface SelectedCell {
  outcome: string;
  design: string;
}

export interface MatrixProps {
  matrix: MatrixType;
  taxonomy: Taxonomy;
  selected: SelectedCell | null;
  onSelect: (cell: MatrixCell) => void;
  /** Esc inside the grid. */
  onClearSelection?: () => void;
  /** The drug's full indication set — denominator for the "n/N IND" badge (ADR-013). */
  totalIndications?: number;
}

function findCell(matrix: MatrixType, outcome: string, design: string): MatrixCell | undefined {
  return matrix.cells.find((c) => c.outcome === outcome && c.design === design);
}

function cellLabel(cell: MatrixCell, badges: string[]): string {
  if (cell.state === "gap") return "gap";
  if (cell.state === "not_scoreable") return "not scoreable";
  const n = cell.count === 1 ? "1 study" : `${cell.count} studies`;
  return cell.state === "partial" && badges.length > 0 ? `${n}, partial coverage: ${badges.join(", ")}` : n;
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
 * Keyboard: roving tabindex; arrows/Home/End move focus, Enter/Space selects, ]/[ jump between gaps, Esc clears.
 */
export function Matrix({ matrix, taxonomy, selected, onSelect, onClearSelection, totalIndications }: MatrixProps) {
  const outcomeByCode = new Map(taxonomy.outcomes.map((o) => [o.code, o] as const));
  const designByCode = new Map(taxonomy.designs.map((d) => [d.code, d] as const));
  const rows = matrix.outcomes.length;
  const cols = matrix.designs.length;
  const selectedPos = selected ? posOf(matrix, selected.outcome, selected.design) : null;
  const [focus, setFocus] = useState<CellPos>(selectedPos ?? { row: 0, col: 0 });
  const tableRef = useRef<HTMLTableElement>(null);
  const primary = new Set(taxonomy.gap_rules.primary_evidence_columns);
  const firstSynthCol = matrix.designs.findIndex((d) => !primary.has(d));
  const primaryCount = matrix.designs.filter((d) => primary.has(d)).length;

  // Keep the roving tab stop on the selection when it changes from outside (URL, nearby-evidence click).
  useEffect(() => {
    if (selectedPos) setFocus(selectedPos);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPos?.row, selectedPos?.col]);

  // Effective tab stop: clamp into the grid; if that spot has no cell, use the first existing cell.
  const clamped: CellPos = { row: Math.min(focus.row, Math.max(rows - 1, 0)), col: Math.min(focus.col, Math.max(cols - 1, 0)) };
  let tabStop: CellPos | null = cellAt(matrix, clamped) ? clamped : null;
  if (!tabStop) {
    outer: for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (cellAt(matrix, { row: r, col: c })) {
          tabStop = { row: r, col: c };
          break outer;
        }
      }
    }
  }

  function focusCell(pos: CellPos) {
    setFocus(pos);
    tableRef.current?.querySelector<HTMLButtonElement>(`[data-row="${pos.row}"][data-col="${pos.col}"]`)?.focus();
  }

  function onKeyDown(e: KeyboardEvent<HTMLTableElement>) {
    // Leave browser/OS shortcuts alone (Cmd+[, Alt+Arrow, Ctrl+[ ...). Ctrl is only ours for Home/End.
    if (e.metaKey || e.altKey) return;
    if (e.ctrlKey && e.key !== "Home" && e.key !== "End") return;
    if (NAV_KEYS.has(e.key as NavKey)) {
      e.preventDefault();
      focusCell(moveFocus(focus, e.key as NavKey, e.ctrlKey, rows, cols));
    } else if (e.key === "]" || e.key === "[") {
      e.preventDefault();
      const next = adjacentGap(matrix, selectedPos ?? focus, e.key === "]" ? 1 : -1);
      const cell = next && cellAt(matrix, next);
      if (next && cell) {
        focusCell(next);
        onSelect(cell);
      }
    } else if (e.key === "Escape") {
      onClearSelection?.();
    }
  }

  const headCell = "p-2 border-b border-line text-left align-bottom font-normal";

  return (
    <Tooltip.Provider delayDuration={150}>
    <table
      ref={tableRef}
      className="border-collapse font-sans text-sm w-full"
      role="grid"
      aria-label="Evidence gap matrix"
      onKeyDown={onKeyDown}
    >
      <thead>
        <tr>
          <th aria-hidden="true" />
          <th
            colSpan={Math.max(primaryCount, 1)}
            className="px-2 pt-1 text-left font-sans text-[10px] uppercase tracking-wider text-muted font-normal"
          >
            Primary evidence
          </th>
          {cols > primaryCount && (
            <th
              colSpan={cols - primaryCount}
              className="egm-col--synthesis-start px-2 pt-1 text-left font-sans text-[10px] uppercase tracking-wider text-muted font-normal"
            >
              Synthesis &amp; models
            </th>
          )}
        </tr>
        <tr>
          <th scope="col" className={`${headCell} sticky left-0 z-10 bg-paper`} />
          {matrix.designs.map((designCode, col) => {
            const design = designByCode.get(designCode);
            const isSelCol = selectedPos?.col === col;
            return (
              <th
                key={designCode}
                scope="col"
                className={`${headCell} ${col === firstSynthCol ? "egm-col--synthesis-start " : ""}${isSelCol ? "bg-sel font-semibold" : ""}`}
              >
                <div className="font-mono text-xs tracking-wide text-ink">{designCode}</div>
                <div className="font-sans text-[11px] text-muted font-normal">{design?.label ?? designCode}</div>
              </th>
            );
          })}
        </tr>
      </thead>
      <tbody>
        {matrix.outcomes.map((outcomeCode, row) => {
          const outcome = outcomeByCode.get(outcomeCode);
          const isSelRow = selectedPos?.row === row;
          return (
            <tr key={outcomeCode}>
              <th
                scope="row"
                className={`p-2 border-b border-line text-left sticky left-0 z-10 align-middle ${isSelRow ? "bg-sel font-semibold" : "bg-paper font-normal"}`}
              >
                <span className="text-[12.5px] text-ink">{outcome?.label ?? outcomeCode}</span>{" "}
                <span className="font-mono text-[10px] text-muted font-normal">{outcomeCode}</span>
              </th>
              {matrix.designs.map((designCode, col) => {
                const cell = findCell(matrix, outcomeCode, designCode);
                if (cell === undefined) return <td key={designCode} />;
                const pos = { row, col };
                const isSelected = selectedPos?.row === row && selectedPos?.col === col;
                const badges = cell.state === "partial" ? deriveBadges(cell, totalIndications) : [];
                const corner = cornerBadges(cell, matrix, taxonomy);
                const outcomeLabel = outcome?.label ?? outcomeCode;
                const designLabel = designByCode.get(designCode)?.label ?? designCode;
                const ariaLabel = [`${outcomeLabel} by ${designLabel}: ${cellLabel(cell, badges)}`, ...corner.map((b) => b.label)].join("; ");
                const tdClass = col === firstSynthCol ? "egm-col--synthesis-start p-1" : "p-1";

                return (
                  <td key={designCode} role="presentation" className={tdClass}>
                    <button
                      type="button"
                      role="gridcell"
                      data-row={row}
                      data-col={col}
                      tabIndex={tabStop?.row === row && tabStop?.col === col ? 0 : -1}
                      aria-selected={isSelected}
                      aria-disabled={cell.state === "not_scoreable" ? "true" : undefined}
                      aria-label={ariaLabel}
                      onClick={() => {
                        setFocus(pos);
                        if (cell.state !== "not_scoreable") onSelect(cell);
                      }}
                      onFocus={() => setFocus(pos)}
                      className={`egm-cell ${stateClassName(cell)}${isSelected ? " egm-cell--selected" : ""}`}
                    >
                      {cell.state === "not_scoreable" ? (
                        <span className="egm-cell--not-scoreable__dot" aria-hidden="true" />
                      ) : (
                        <span className="flex flex-col items-center gap-0.5 py-1">
                          <span>{cell.state === "gap" ? "Gap" : cell.count}</span>
                          {badges.length > 0 && (
                            <span className="flex flex-wrap gap-0.5 justify-center px-1.5">
                              {badges.map((badge) => (
                                <span
                                  key={badge}
                                  className="font-mono text-[8px] uppercase tracking-normal text-gap bg-gap-bg px-0.5 rounded-sm leading-tight whitespace-nowrap"
                                >
                                  {badge}
                                </span>
                              ))}
                            </span>
                          )}
                        </span>
                      )}
                      {corner.length > 0 && (
                        <span className="egm-corner" aria-hidden="true">
                          {corner.map((b) => (
                            <Tooltip.Root key={b.key}>
                              <Tooltip.Trigger asChild>
                                <span>{b.glyph}</span>
                              </Tooltip.Trigger>
                              <Tooltip.Portal>
                                <Tooltip.Content
                                  sideOffset={4}
                                  className="z-50 border border-ink bg-paper px-2 py-1 font-sans text-[11px] text-ink"
                                >
                                  {b.label}
                                </Tooltip.Content>
                              </Tooltip.Portal>
                            </Tooltip.Root>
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
    </Tooltip.Provider>
  );
}
