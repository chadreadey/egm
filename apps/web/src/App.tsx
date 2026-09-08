import { useEffect, useState } from "react";
import { buildMatrix } from "@egm/shared";
import type { MapRun, MapRunInput, MatrixCell } from "@egm/shared";
import { Matrix, type SelectedCell } from "./components/Matrix";
import { Legend } from "./components/Legend";
import { CellDrawer } from "./components/CellDrawer";
import { PipelineTracker } from "./components/PipelineTracker";
import { RunProgress } from "./components/RunProgress";
import { ProvenancePanel } from "./components/ProvenancePanel";
import { GapCards } from "./components/GapCards";
import { LegibilityToggle } from "./components/LegibilityToggle";
import { InputRail } from "./components/InputRail";
import { RunStatus } from "./components/RunStatus";
import { NeedsReviewTray } from "./components/NeedsReviewTray";
import { ResearchAgendaPanel } from "./components/ResearchAgendaPanel";
import { RunLibrary } from "./components/RunLibrary";
import { useRun } from "./hooks/useRun";
import { deriveTrackerSteps } from "./lib/deriveTrackerSteps";
import { deriveExclusions } from "./lib/deriveExclusions";
import { M1_TAXONOMY_SUBJECT } from "./lib/taxonomySubject";
import { listRuns } from "./api/client";
import {
  demoExclusions,
  demoGaps,
  demoMatrix,
  demoPipeline,
  demoQueries,
  demoStudies,
  demoTaxonomy,
  demoTotalIndications,
} from "./__fixtures__/demoRun";

/**
 * Demo ordering per docs/01-architecture/frontend.md ("Demo ordering (C2)"):
 * masthead -> illustrative-data caveat -> tracker -> legend -> matrix -> drawer ->
 * provenance -> gap cards -> footer disclosure line. Provenance outranks the gap
 * narratives for this audience, so it stays above the gap cards, not tucked away.
 *
 * Live-run wiring (EGM-3 UI half / EGM-11): while `state === "idle"` and no run has been
 * started, the illustrative fixture below is shown exactly as before. Once a run has been
 * submitted (or reopened from the library), the fixture is replaced by the live `MapRun` —
 * tracker driven by SSE events, matrix from `buildMatrix(run.studies, ...)`, and the
 * failure/partial banner, needs-review tray, and attributed research-agenda panel that a
 * live run (and only a live run) can have.
 */
export function App() {
  const [selected, setSelected] = useState<SelectedCell | null>(null);
  const [selectedCell, setSelectedCell] = useState<MatrixCell | null>(null);
  const [library, setLibrary] = useState<MapRun[]>([]);
  const { state, run, events, error, percent, stageLabel, stageDone, stageTotal, elapsedMs, submit, open } = useRun();

  useEffect(() => {
    let cancelled = false;
    listRuns()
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
  }, [state]);

  function handleSelect(cell: MatrixCell) {
    setSelected({ outcome: cell.outcome, design: cell.design });
    setSelectedCell(cell);
  }

  function handleSubmit(input: MapRunInput, provider: string) {
    setSelected(null);
    setSelectedCell(null);
    void submit(input, provider);
  }

  function handleOpen(runId: string) {
    setSelected(null);
    setSelectedCell(null);
    void open(runId);
  }

  const hasLiveRun = state !== "idle";
  const isRunning = state === "submitting" || state === "running";

  const liveMatrix = run ? buildMatrix(run.studies, demoTaxonomy, M1_TAXONOMY_SUBJECT) : null;
  const trackerSteps = hasLiveRun ? deriveTrackerSteps(events) : demoPipeline;

  return (
    <main className="max-w-5xl mx-auto p-8 space-y-8">
      <header>
        <h1 className="font-serif text-2xl text-ink">Evidence Gap Mapper</h1>
        <p className="font-sans text-sm text-ink/60 mt-1">
          {run
            ? `${run.input.subjects.join(", ")} — taxonomy ${run.taxonomy_version} — model ${run.model_id}`
            : `ustekinumab — biosimilar switching, taxonomy ${demoTaxonomy.version} (${demoTaxonomy.profile})`}
        </p>
      </header>

      <section aria-label="Start a run" className="border border-line rounded-md p-4">
        <InputRail onSubmit={handleSubmit} disabled={isRunning} />
      </section>

      <RunLibrary runs={library} onOpen={handleOpen} />

      {!hasLiveRun && (
        <p
          role="note"
          className="font-mono text-xs uppercase tracking-wide text-amber bg-amber-bg border border-amber/30 rounded px-3 py-2 inline-block"
        >
          Illustrative data — fabricated for this demo, not a validated evidence assessment.
        </p>
      )}

      {(state === "failed" || state === "partial") && (
        <RunStatus
          status={state}
          {...(error ? { error } : {})}
          quarantinedCount={run?.quarantined_batches?.length ?? 0}
        />
      )}

      <section aria-label="Pipeline">
        <PipelineTracker steps={trackerSteps} />
        {isRunning && (
          <div className="mt-3">
            <RunProgress
              percent={percent}
              stageLabel={stageLabel}
              elapsedMs={elapsedMs}
              {...(stageDone !== undefined ? { stageDone } : {})}
              {...(stageTotal !== undefined ? { stageTotal } : {})}
            />
          </div>
        )}
      </section>

      <section aria-label="Legend">
        <Legend />
      </section>

      <section aria-label="Matrix">
        <Matrix
          matrix={hasLiveRun && liveMatrix ? liveMatrix : demoMatrix}
          taxonomy={demoTaxonomy}
          selected={selected}
          onSelect={handleSelect}
          {...(hasLiveRun ? {} : { totalIndications: demoTotalIndications })}
        />
        <div className="mt-2">
          <LegibilityToggle />
        </div>
      </section>

      <CellDrawer
        cell={selectedCell}
        studies={hasLiveRun ? (run?.studies ?? []) : demoStudies}
        matrix={hasLiveRun && liveMatrix ? liveMatrix : demoMatrix}
        taxonomy={demoTaxonomy}
      />

      <ProvenancePanel
        queries={hasLiveRun ? (run?.queries ?? []) : demoQueries}
        exclusions={hasLiveRun ? deriveExclusions(run?.studies ?? []) : demoExclusions}
      />

      {hasLiveRun && run && <NeedsReviewTray studies={run.studies} />}

      <GapCards gaps={hasLiveRun ? (run?.gaps ?? []) : demoGaps} />

      {hasLiveRun && run && <ResearchAgendaPanel items={run.research_agenda} studies={run.studies} />}

      <footer className="font-sans text-xs text-ink/50 border-t border-line pt-4">
        This tool surfaces evidence gaps to prioritize future research; it does not replace
        clinical or regulatory judgment, and coverage is limited to what free public sources
        return. Taxonomy rows outside this drug's profile are omitted, not shown empty.
      </footer>
    </main>
  );
}
