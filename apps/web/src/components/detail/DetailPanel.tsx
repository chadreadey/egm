import { useState } from "react";
import { isPrimaryEvidence } from "@egm/shared";
import type { CellState, ExecutedQuery, Matrix, MatrixCell, Study, Taxonomy } from "@egm/shared";
import { cornerBadges } from "../../lib/cornerBadges";
import { NearbyEvidence } from "./NearbyEvidence";
import { SearchScope } from "./SearchScope";
import { StudyList } from "./StudyList";

export interface DetailPanelProps {
  cell: MatrixCell | null;
  studies: Study[]; // all run studies; the panel filters
  matrix: Matrix;
  taxonomy: Taxonomy;
  queries: ExecutedQuery[]; // run-wide
  quarantinedCount: number;
  onSelectCell: (cell: MatrixCell) => void;
}

/** needs_review studies are excluded from the matrix, so this counts by classification. */
export function tentativeInCell(studies: Study[], cell: Pick<MatrixCell, "outcome" | "design">): Study[] {
  return studies.filter(
    (s) => s.needs_review && s.classification?.design === cell.design && s.classification.outcomes.includes(cell.outcome),
  );
}

const STATE_TAG_LABEL: Record<CellState, string> = {
  evidence: "Evidence",
  partial: "Partial coverage",
  gap: "Gap",
  not_scoreable: "Not scoreable",
};

const STATE_TAG_CLASS: Record<CellState, string> = {
  gap: "text-gap border border-gap bg-gap-bg",
  evidence: "text-ev-fg border border-ev-3 bg-ev-1",
  partial: "text-ink-2 border border-dashed border-ink-2",
  not_scoreable: "text-muted border border-line",
};

interface Facet {
  key: "adult" | "pediatric" | "us" | "ex_us";
  label: string;
}

const FACETS: Facet[] = [
  { key: "adult", label: "Adult" },
  { key: "pediatric", label: "Pediatric" },
  { key: "us", label: "US" },
  { key: "ex_us", label: "Ex-US" },
];

const TAG = "font-mono text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded-sm";

function Chip({ tone, children }: { tone: "observed" | "missing"; children: React.ReactNode }) {
  return (
    <span
      className={`inline-block font-mono text-[11px] uppercase tracking-wide px-1.5 py-0.5 rounded-sm mr-1 mb-1 ${
        tone === "observed" ? "text-ev-fg bg-ev-1" : "text-gap bg-gap-bg"
      }`}
    >
      {children}
    </span>
  );
}

/**
 * Detail panel for the selected cell: coverage facets, grouped studies, search scope
 * (gap/partial), nearby evidence (gap), and the "what's missing" placeholder. No model
 * call happens here — the endpoint lands later.
 */
export function DetailPanel({ cell, studies, matrix, taxonomy, queries, quarantinedCount, onSelectCell }: DetailPanelProps) {
  const [showPlaceholder, setShowPlaceholder] = useState(false);

  if (cell === null) {
    return (
      <aside aria-label="Cell detail" className="font-sans text-sm text-muted p-4">
        <p>Select a cell to see its evidence.</p>
        <p className="font-mono text-[11px] mt-1">Arrow keys move · Enter opens · [ ] jump between gaps</p>
      </aside>
    );
  }

  const outcome = taxonomy.outcomes.find((o) => o.code === cell.outcome);
  const design = taxonomy.designs.find((d) => d.code === cell.design);
  const isGap = cell.state === "gap";
  const isPartial = cell.state === "partial";

  const cellStudies = studies.filter((s) => cell.study_ids.includes(s.id));
  const badges = cornerBadges(cell, matrix, taxonomy);

  const observedFacets = isGap ? [] : FACETS.filter((f) => cell.coverage[f.key]);
  const missingFacets = isGap ? FACETS : FACETS.filter((f) => !cell.coverage[f.key]);

  return (
    <aside aria-label="Cell detail" className="font-sans text-sm text-ink p-4">
      <header className="mb-3">
        <h2 className="font-serif text-[17px] font-semibold">
          {outcome?.label ?? cell.outcome} × {design?.label ?? cell.design}
        </h2>
        <div className="flex items-center gap-1.5 flex-wrap mt-1">
          <span className={`${TAG} ${STATE_TAG_CLASS[cell.state]}`}>{STATE_TAG_LABEL[cell.state]}</span>
          {badges.map((b) => (
            <span key={b.key} title={b.label} className={`${TAG} text-ink-2 border border-line`}>
              {b.label.split(":")[0]}
            </span>
          ))}
        </div>
        <div className="font-mono text-[11px] text-muted mt-1">
          {cell.outcome}.{cell.design} · {cell.count} {cell.count === 1 ? "study" : "studies"} ·{" "}
          {isPrimaryEvidence(taxonomy, cell.design) ? "primary evidence" : "does not suppress gaps"}
        </div>
      </header>

      <div className="grid grid-cols-2 gap-4 mb-4">
        <div>
          <h3 className="font-sans text-[10px] uppercase tracking-[.08em] text-muted font-semibold mb-1">Observed</h3>
          {observedFacets.length === 0 ? (
            <Chip tone="observed">Nothing</Chip>
          ) : (
            observedFacets.map((f) => (
              <Chip key={f.key} tone="observed">
                {f.label}
              </Chip>
            ))
          )}
        </div>
        <div>
          <h3 className="font-sans text-[10px] uppercase tracking-[.08em] text-muted font-semibold mb-1">Not observed</h3>
          {missingFacets.length === 0 ? (
            <Chip tone="missing">Nothing missing</Chip>
          ) : (
            missingFacets.map((f) => (
              <Chip key={f.key} tone="missing">
                {f.label}
              </Chip>
            ))
          )}
        </div>
      </div>

      {cell.count > 0 && <StudyList studies={cellStudies} />}

      {(isGap || isPartial) && (
        <SearchScope queries={queries} tentativeCount={tentativeInCell(studies, cell).length} quarantinedCount={quarantinedCount} />
      )}

      {isGap && <NearbyEvidence cell={cell} matrix={matrix} taxonomy={taxonomy} onSelectCell={onSelectCell} />}

      {(isGap || isPartial) && (
        <div>
          <button
            type="button"
            className="font-sans text-xs border border-line rounded px-2 py-1 hover:bg-sel"
            onClick={() => setShowPlaceholder(true)}
          >
            {isGap ? "What could I study here?" : "What's still missing here?"}
          </button>
          {showPlaceholder && (
            <div className="mt-2 border border-dashed border-line rounded-sm p-3 text-xs text-ink-2">
              <p>{isGap ? "Generated proposed-study text would appear here." : "Generated missing-coverage text would appear here."}</p>
              <p className="font-mono text-[10px] uppercase tracking-wide text-muted mt-2">
                Generated on request · grounded in this cell only · not yet wired
              </p>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
