import { useState } from "react";
import type { CellState, Matrix, MatrixCell, Study, Taxonomy } from "@egm/shared";

export interface CellDrawerProps {
  cell: MatrixCell | null;
  studies: Study[];
  matrix: Matrix;
  taxonomy: Taxonomy;
}

const STATE_PILL_LABEL: Record<CellState, string> = {
  evidence: "Evidence",
  partial: "Partial coverage",
  gap: "Gap",
  not_scoreable: "Not scoreable",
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

function Chip({ tone, children }: { tone: "observed" | "missing"; children: React.ReactNode }) {
  return (
    <span
      className={`inline-block font-mono text-[11px] uppercase tracking-wide px-1.5 py-0.5 rounded-sm mr-1 mb-1 ${
        tone === "observed" ? "bg-teal/15 text-teal" : "bg-amber-bg text-amber"
      }`}
    >
      {children}
    </span>
  );
}

/**
 * The deterministic coverage block, study list, and (for gap/partial cells) the
 * "what's missing / what could I study" placeholder. No model call happens in this
 * unit — that endpoint lands later; here it's a stamped placeholder card.
 */
export function CellDrawer({ cell, studies, matrix, taxonomy }: CellDrawerProps) {
  const [showPlaceholder, setShowPlaceholder] = useState(false);

  if (cell === null) {
    return (
      <section aria-expanded={false} aria-label="Cell detail" className="font-sans text-sm text-ink/60 p-4">
        Select a cell in the matrix to see its evidence.
      </section>
    );
  }

  const outcome = taxonomy.outcomes.find((o) => o.code === cell.outcome);
  const design = taxonomy.designs.find((d) => d.code === cell.design);
  const isGap = cell.state === "gap";
  const isPartial = cell.state === "partial";
  const isPayer = matrix.payer_gap_rows.includes(cell.outcome) && cell.flags.includes("payer_gap");

  const cellStudies = studies.filter((s) => cell.study_ids.includes(s.id));

  const observedFacets = isGap ? [] : FACETS.filter((f) => cell.coverage[f.key]);
  const missingFacets = isGap ? FACETS : FACETS.filter((f) => !cell.coverage[f.key]);

  return (
    <section aria-expanded={true} aria-label="Cell detail" className="font-sans text-sm text-ink border border-line rounded-md p-4">
      <header className="mb-3">
        <div className="flex items-center gap-2 flex-wrap">
          <h2 className="font-serif text-lg">
            {outcome?.label ?? cell.outcome} × {design?.label ?? cell.design}
          </h2>
          <span
            className={`font-mono text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded-sm ${
              isGap
                ? "bg-amber-bg text-amber"
                : cell.state === "not_scoreable"
                  ? "bg-line/40 text-ink/60"
                  : "bg-teal/15 text-teal"
            }`}
          >
            {STATE_PILL_LABEL[cell.state]}
          </span>
          {isPayer && (
            <span className="font-mono text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded-sm bg-amber-bg text-amber">
              PAYER GAP
            </span>
          )}
        </div>
        <div className="font-mono text-xs text-ink/50 mt-1">
          {cell.outcome} × {cell.design} · {design?.primary_evidence ? "primary evidence" : "non-suppressing"}
        </div>
      </header>

      <div className="grid grid-cols-2 gap-4 mb-4">
        <div>
          <h3 className="font-sans text-xs uppercase tracking-wide text-ink/60 mb-1">Observed</h3>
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
          <h3 className="font-sans text-xs uppercase tracking-wide text-ink/60 mb-1">Not observed</h3>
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

      <h3 className="font-sans text-xs uppercase tracking-wide text-ink/60 mb-1">Studies ({cellStudies.length})</h3>
      {cellStudies.length === 0 ? (
        <p className="text-xs text-ink/60 mb-3">No studies in this cell.</p>
      ) : (
        <ul className="text-xs space-y-1 mb-3">
          {cellStudies.map((s) => (
            <li key={s.id} className="flex gap-2">
              <span className="font-mono text-ink/50">{s.id}</span>
              <span>{s.title}</span>
            </li>
          ))}
        </ul>
      )}

      {(isGap || isPartial) && (
        <div>
          <button
            type="button"
            className="font-sans text-xs border border-line rounded px-2 py-1 hover:bg-line/30"
            onClick={() => setShowPlaceholder(true)}
          >
            {isGap ? "What could I study here?" : "What's still missing here?"}
          </button>
          {showPlaceholder && (
            <div className="mt-2 border border-dashed border-line rounded-md p-3 text-xs text-ink/70">
              <p>{isGap ? "Generated proposed-study text would appear here." : "Generated missing-coverage text would appear here."}</p>
              <p className="font-mono text-[10px] uppercase tracking-wide text-ink/50 mt-2">
                Generated on request · grounded in this cell only · not yet wired
              </p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
