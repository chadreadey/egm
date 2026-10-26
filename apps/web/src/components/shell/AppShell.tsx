import { useEffect, useRef, useState } from "react";
import { buildMatrix, subjectForRun } from "@egm/shared";
import type { MapRun, MapRunInput, Matrix } from "@egm/shared";
import { Matrix as MatrixGrid } from "../Matrix";
import { Legend } from "../Legend";
import { DetailPanel } from "../detail/DetailPanel";
import { ProvenancePanel } from "../ProvenancePanel";
import { GapCards } from "../GapCards";
import { InputRail } from "../InputRail";
import { RunStatus } from "../RunStatus";
import { NeedsReviewTray } from "../NeedsReviewTray";
import { ResearchAgendaPanel } from "../ResearchAgendaPanel";
import { useRun } from "../../hooks/useRun";
import { useSelection } from "../../hooks/useSelection";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { deriveTrackerSteps } from "../../lib/deriveTrackerSteps";
import { deriveExclusions } from "../../lib/deriveExclusions";
import { getSession, listFeaturedRuns, listRuns } from "../../api/client";
import {
  demoExclusions,
  demoGaps,
  demoMatrix,
  demoPipeline,
  demoQueries,
  demoStudies,
  demoTaxonomy,
  demoTotalIndications,
} from "../../__fixtures__/demoRun";
import { Rail } from "./Rail";
import { RunHeader } from "./RunHeader";
import { CenterTabs } from "./CenterTabs";
import { DetailSheet } from "./DetailSheet";
import { ProfileNotice } from "./ProfileNotice";

const EMPTY_MATRIX: Matrix = { taxonomy_version: "", outcomes: [], designs: [], cells: [], payer_gap_rows: [] };

/**
 * Three-pane shell: rail | center (header, tabs, disclosure) | cell detail.
 *
 * While `state === "idle"` the illustrative fixture is shown; once a run is submitted (or
 * opened from the library / URL) it is replaced by the live `MapRun`, and the live-only Review
 * and Research agenda tabs appear.
 *
 * Public page vs workbench (security-privacy.md): on the public page the library is the featured
 * example runs and the Model select is hidden (public runs use the server default, under a daily
 * cap). In the workbench the library is every run (`GET /api/runs`) and the Model select is back.
 */
export interface AppShellProps {
  workbench: boolean;
}

export function AppShell({ workbench }: AppShellProps) {
  const [showNewRun, setShowNewRun] = useState(false);
  const [railOpen, setRailOpen] = useState(false);
  const lastCellRef = useRef<HTMLElement | null>(null);
  const wide = useMediaQuery("(min-width: 1280px)");
  const narrow = !useMediaQuery("(min-width: 900px)");
  const [library, setLibrary] = useState<MapRun[]>([]);
  const [canSignOut, setCanSignOut] = useState(false);
  const { selection, selectCell, setTab, setRun } = useSelection();
  const { state, run, events, error, percent, stageLabel, stageDone, stageTotal, elapsedMs, submit, open } = useRun();

  useEffect(() => {
    if (!workbench) return;
    let cancelled = false;
    getSession()
      .then((s) => {
        if (!cancelled) setCanSignOut(s.login && s.workbench);
      })
      .catch(() => {
        // Sign-out is optional chrome, like the library below.
      });
    return () => {
      cancelled = true;
    };
  }, [workbench]);

  useEffect(() => {
    let cancelled = false;
    (workbench ? listRuns() : listFeaturedRuns())
      .then((runs) => {
        if (!cancelled) setLibrary(runs);
      })
      .catch(() => {
        // The run library is optional chrome; a failed fetch here must never block the
        // run view itself.
      });
    return () => {
      cancelled = true;
    };
    // Re-fetch whenever a run reaches a terminal state, so a just-finished run shows up.
  }, [state, workbench]);

  // Opens a run named in the URL (library click, Back/Forward or page load). Keyed on the URL's
  // run id alone: open() clears `run` first, so depending on `run?.id` would re-fire it. A run
  // submitted in this session deliberately does NOT write `run=` to the URL: its id is only
  // known after the POST resolves, and pushing it would call open() while the submit's own SSE
  // subscription is in flight.
  const runId = selection.runId;
  useEffect(() => {
    if (runId !== null) void open(runId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runId]);

  // Esc closes the narrow-layout rail overlay.
  useEffect(() => {
    if (!railOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setRailOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [railOpen]);

  function handleSubmit(input: MapRunInput, provider: string) {
    void submit(input, provider);
    setRun(null);
    setShowNewRun(false);
  }

  const hasLiveRun = state !== "idle";
  const isRunning = state === "submitting" || state === "running";

  const liveMatrix = run ? buildMatrix(run.studies, demoTaxonomy, subjectForRun(run)) : null;
  // A live run that has not produced a MapRun yet (submitting, failed submit, unknown ?run=)
  // must never fall back to the fabricated demo matrix.
  const awaitingRun = hasLiveRun && !run;
  const matrixShown: Matrix = hasLiveRun ? (liveMatrix ?? EMPTY_MATRIX) : demoMatrix;
  const studies = hasLiveRun ? (run?.studies ?? []) : demoStudies;
  const queries = hasLiveRun ? (run?.queries ?? []) : demoQueries;
  const trackerSteps = hasLiveRun ? deriveTrackerSteps(events) : demoPipeline;

  const selectedCell = selection.cell
    ? (matrixShown.cells.find((c) => c.outcome === selection.cell!.outcome && c.design === selection.cell!.design) ??
      null)
    : null;
  const onSelect = (cell: { outcome: string; design: string }) => {
    selectCell({ outcome: cell.outcome, design: cell.design });
  };

  // Resolve the focus-return target at close time so it follows the *current* selection
  // (Nearby evidence, another cell click, or a URL-restored selection).
  function closeSheet() {
    lastCellRef.current = document.querySelector<HTMLElement>('[role="gridcell"][aria-selected="true"]');
    selectCell(null);
  }

  const gaps = hasLiveRun ? (run?.gaps ?? []) : demoGaps;

  const rail = (
      <Rail
        library={library}
        workbench={workbench}
        canSignOut={canSignOut}
        {...(hasLiveRun && run ? { currentRunId: run.id } : {})}
        steps={trackerSteps}
        {...(isRunning ? { progress: { percent, stageLabel, elapsedMs, ...(stageDone !== undefined ? { stageDone } : {}), ...(stageTotal !== undefined ? { stageTotal } : {}) } } : {})}
        onNewRun={() => {
          setShowNewRun(true);
          setRailOpen(false);
        }}
        onOpenRun={(id) => {
          setShowNewRun(false);
          setRailOpen(false);
          setRun(id);
        }}
      />
  );

  const detail = (
    <DetailPanel
      key={selectedCell ? `${selectedCell.outcome}.${selectedCell.design}` : "none"}
      cell={selectedCell}
      studies={studies}
      matrix={matrixShown}
      taxonomy={demoTaxonomy}
      queries={queries}
      quarantinedCount={run?.quarantined_batches?.length ?? 0}
      onSelectCell={onSelect}
    />
  );

  return (
    <div
      className={`grid h-screen bg-paper text-ink ${
        wide ? "grid-cols-[240px_minmax(0,1fr)_420px]" : narrow ? "grid-cols-1" : "grid-cols-[240px_minmax(0,1fr)]"
      }`}
    >
      {narrow ? (
        railOpen && (
          <>
            <button
              type="button"
              aria-label="Close menu backdrop"
              tabIndex={-1}
              onClick={() => setRailOpen(false)}
              className="fixed inset-0 z-10 cursor-default bg-ink/30"
            />
            <div
              id="rail-overlay"
              className="fixed inset-y-0 left-0 z-20 flex w-[min(280px,92vw)] flex-col bg-paper shadow-xl [&>nav]:min-h-0 [&>nav]:flex-1"
            >
              <button
                type="button"
                onClick={() => setRailOpen(false)}
                className="self-end px-3 pt-2 font-sans text-sm text-muted underline hover:text-ink"
              >
                Close menu
              </button>
              {rail}
            </div>
          </>
        )
      ) : (
        rail
      )}

      <main className="flex min-w-0 flex-col overflow-auto">
        {narrow && (
          <div className="px-7 pt-4">
            <button
              type="button"
              aria-expanded={railOpen}
              aria-controls="rail-overlay"
              onClick={() => setRailOpen((o) => !o)}
              className="rounded border border-line px-3 py-1 font-sans text-sm text-ink"
            >
              Menu
            </button>
          </div>
        )}
        {showNewRun ? (
          <section aria-label="Start a run" className="max-w-xl px-7 py-5">
            <h2 className="mb-3 font-serif text-2xl">New run</h2>
            <InputRail onSubmit={handleSubmit} disabled={isRunning} showProvider={workbench} />
            {!workbench && (
              <p className="mt-2 font-sans text-[11px] text-muted">
                Each run calls a language model, so the public demo allows a few runs per day.
              </p>
            )}
            <button
              type="button"
              onClick={() => setShowNewRun(false)}
              className="mt-3 font-sans text-sm text-muted underline hover:text-ink"
            >
              Cancel
            </button>
          </section>
        ) : (
          <>
            <RunHeader run={run} live={hasLiveRun} failed={state === "failed"} studyCount={studies.length} taxonomy={demoTaxonomy} />
            {(state === "failed" || state === "partial") && (
              <div className="px-7 pb-3">
                <RunStatus
                  status={state}
                  {...(error ? { error } : {})}
                  quarantinedCount={run?.quarantined_batches?.length ?? 0}
                  onShowNeedsReview={() => setTab("review")}
                />
              </div>
            )}
            <CenterTabs
              tab={selection.tab}
              onTab={setTab}
              gapCount={gaps.length}
              {...(hasLiveRun
                ? {
                    reviewCount: studies.filter((s) => s.needs_review).length,
                    agendaCount: run?.research_agenda.length ?? 0,
                  }
                : {})}
              panels={{
                matrix: awaitingRun ? (
                  <p className="py-10 font-sans text-sm text-muted">
                    {state === "failed"
                      ? "No evidence map — the run did not finish."
                      : "Mapping evidence… the matrix appears when the run finishes."}
                  </p>
                ) : (
                  <>
                    <MatrixGrid
                      matrix={matrixShown}
                      taxonomy={demoTaxonomy}
                      selected={selection.cell}
                      onSelect={onSelect}
                      onClearSelection={() => selectCell(null)}
                      {...(hasLiveRun ? {} : { totalIndications: demoTotalIndications })}
                    />
                    <Legend />
                  </>
                ),
                gaps: <GapCards gaps={gaps} {...(hasLiveRun && run ? { stamp: `${run.model_id} · run ${run.created_at.slice(0, 10)}` } : {})} />,
                provenance: (
                  <ProvenancePanel
                    queries={queries}
                    exclusions={hasLiveRun ? deriveExclusions(run?.studies ?? []) : demoExclusions}
                  />
                ),
                review: <NeedsReviewTray studies={studies} />,
                agenda: <ResearchAgendaPanel items={run?.research_agenda ?? []} studies={studies} />,
              }}
            />
            {run && <ProfileNotice taxonomy={demoTaxonomy} subject={run.taxonomy_subject} drug={run.input.subjects[0] ?? ""} />}
            <footer className="mt-auto border-t border-line px-7 py-4 font-sans text-xs text-muted">
              This tool surfaces evidence gaps to prioritize future research; it does not replace
              clinical or regulatory judgment, and coverage is limited to what free public sources
              return. Taxonomy rows outside this drug's profile are omitted, not shown empty.
            </footer>
          </>
        )}
      </main>

      {wide ? (
        // DetailPanel renders the <aside aria-label="Cell detail"> landmark itself.
        <div className="overflow-auto border-l border-line bg-paper">{detail}</div>
      ) : (
        <DetailSheet open={selectedCell !== null} onClose={closeSheet} returnFocusTo={lastCellRef.current}>
          {detail}
        </DetailSheet>
      )}
    </div>
  );
}
