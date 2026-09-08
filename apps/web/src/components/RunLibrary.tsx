import type { MapRun, RunStatus } from "@egm/shared";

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
}

function subjectsOf(r: RunSummary | MapRun): string[] {
  if ("input" in r && r.input) return r.input.subjects;
  return (r as RunSummary).subjects ?? [];
}

/** Tiny list of previous runs (`GET /api/runs`) so one can be reopened without re-running. */
export function RunLibrary({ runs, onOpen }: RunLibraryProps) {
  if (runs.length === 0) return null;

  return (
    <section aria-label="Run library" className="font-sans text-xs text-ink/70">
      <h2 className="font-mono uppercase tracking-wide text-ink/50 mb-1">Previous runs</h2>
      <ul className="space-y-1">
        {runs.map((r) => (
          <li key={r.id}>
            <button
              type="button"
              onClick={() => onOpen(r.id)}
              className="underline hover:text-ink"
            >
              {subjectsOf(r).join(", ")} — {r.status} ({new Date(r.created_at).toLocaleString()})
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
