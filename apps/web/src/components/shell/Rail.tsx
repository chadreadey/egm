import type { MapRun } from "@egm/shared";
import { PipelineTracker, type PipelineStep } from "../PipelineTracker";
import { RunProgress, type RunProgressProps } from "../RunProgress";
import { RunLibrary } from "../RunLibrary";

export interface RailProps {
  library: MapRun[];
  steps: PipelineStep[];
  /** Present only while a run is in flight. */
  progress?: RunProgressProps;
  onNewRun: () => void;
  onOpenRun: (runId: string) => void;
  currentRunId?: string;
  /** Workbench: badge the wordmark and title the library "Runs"; public: "Example runs". */
  workbench: boolean;
  /** Show a Sign out link (workbench with a password set). */
  canSignOut: boolean;
}

/** Left pane: wordmark, new-run button, run library, vertical pipeline tracker. */
export function Rail({ library, steps, progress, onNewRun, onOpenRun, currentRunId, workbench, canSignOut }: RailProps) {
  return (
    <nav aria-label="Workspace" className="flex flex-col gap-5 overflow-auto border-r border-line bg-paper p-4">
      <div>
        <h1 className="font-serif text-[17px] text-ink">Evidence Gap Mapper</h1>
        {workbench && (
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="font-mono text-[10px] uppercase tracking-wide text-muted">Workbench</span>
            {canSignOut && (
              <a href="/logout" className="font-sans text-xs text-muted underline hover:text-ink">
                Sign out
              </a>
            )}
          </div>
        )}
      </div>
      <button type="button" onClick={onNewRun} className="w-full rounded-sm bg-ink px-3 py-2 font-sans text-sm text-paper">
        + New run
      </button>
      <RunLibrary
        runs={library}
        onOpen={onOpenRun}
        title={workbench ? "Runs" : "Example runs"}
        {...(currentRunId ? { currentRunId } : {})}
      />
      <section aria-label="Pipeline">
        <PipelineTracker steps={steps} vertical />
        {progress && (
          <div className="mt-3">
            <RunProgress {...progress} />
          </div>
        )}
      </section>
      <p className="mt-auto font-mono text-[11px] text-muted">Arrow keys move in the matrix · Esc clears</p>
    </nav>
  );
}
