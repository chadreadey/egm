import type { MapRun, RunStatus } from "@egm/shared";
import { isRunInProgressStatus } from "../hooks/useRun";

/** What `GET /api/runs` actually returns — a summary, not a full MapRun. A full MapRun also satisfies it. */
export interface RunSummary {
  id: string;
  created_at: string;
  status: RunStatus;
  subjects?: string[];
  input?: { subjects: string[] };
}

export interface RunLibraryProps {
  runs: Array<RunSummary | MapRun>;
  onOpen: (runId: string) => void;
  /** The run currently loaded; its row is marked. */
  currentRunId?: string;
  /** Section heading — "Runs" in the workbench, "Example runs" on the public page. */
  title?: string;
}

function subjectsOf(r: RunSummary | MapRun): string[] {
  if ("input" in r && r.input) return r.input.subjects;
  return (r as RunSummary).subjects ?? [];
}

/** A stale "queued"/"screening"/etc. label reads as broken chrome once a run is reopened after
 * a reload — reopening it resubscribes to its live event stream (see useRun.ts's `open`), so
 * the library labels it "in progress" up front rather than naming the coarse internal status. */
function statusLabel(status: RunStatus): string {
  return isRunInProgressStatus(status) ? "in progress" : status;
}

/** Tiny list of previous runs (`GET /api/runs`) so one can be reopened without re-running. */
export function RunLibrary({ runs, onOpen, currentRunId, title = "Runs" }: RunLibraryProps) {
  if (runs.length === 0) return null;

  return (
    <section aria-label={title} className="font-sans text-xs text-ink-2">
      <h2 className="text-[10px] uppercase tracking-[.08em] text-muted font-semibold mb-1">{title}</h2>
      <ul>
        {runs.map((r) => (
          <li key={r.id}>
            <button
              type="button"
              onClick={() => onOpen(r.id)}
              aria-current={r.id === currentRunId ? "true" : undefined}
              className={`block w-full border-l-2 px-2 py-1.5 text-left hover:bg-sel ${
                r.id === currentRunId ? "border-ink bg-sel font-semibold" : "border-transparent"
              }`}
            >
              <span className="block text-ink">
                {subjectsOf(r).join(", ")} — {statusLabel(r.status)}
              </span>
              <span className="block font-mono text-[10px] font-normal text-muted">
                {new Date(r.created_at).toLocaleString()}
                {"studies" in r ? ` · ${r.studies.length} ${r.studies.length === 1 ? "study" : "studies"}` : ""}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
