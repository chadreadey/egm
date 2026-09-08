// In-process FIFO job queue, concurrency 1 (EGM-3/EGM-12). Job state lives in memory; the
// persisted status/run lives in SQLite (db.ts) so a restart can still answer GET /api/runs/:id
// for a completed run (an in-flight run is lost on restart — acceptable for M1's single
// in-process queue). SSE subscribers per run id replay events seen so far, then stream live.
import type { MapRun, MapRunInput } from "@egm/shared";
import type { PipelineEvent } from "@egm/pipeline";
import type { Store } from "./db.js";

/** `profileId` is the requested provider profile (e.g. "kimi-groq", "claude") — passed through
 * unchanged from `Queue.enqueue` so a fresh, per-job model client can be built from it (see
 * apps/api/src/deps.ts's `createRunPipelineDeps`); this is what lets two queued runs each use a
 * different provider without a server restart. */
export type RunPipelineFn = (
  input: MapRunInput,
  onEvent: (e: PipelineEvent) => void,
  profileId: string,
) => Promise<MapRun>;

interface Job {
  id: string;
  input: MapRunInput;
  profileId: string;
}

export interface Queue {
  enqueue(id: string, input: MapRunInput, profileId: string): void;
  subscribe(runId: string, listener: (event: PipelineEvent) => void): () => void;
  eventsSoFar(runId: string): PipelineEvent[];
}

export function createQueue(store: Store, runPipeline: RunPipelineFn): Queue {
  const jobs: Job[] = [];
  const listeners = new Map<string, Set<(event: PipelineEvent) => void>>();
  const history = new Map<string, PipelineEvent[]>();
  let draining = false;

  // Persist the coarse stage so GET /api/runs/:id reflects an in-flight run — without this a
  // paced run reads as "queued" for its entire duration (observed on the first live run).
  const STAGE_STATUS: Record<string, MapRun["status"]> = {
    retrieve: "retrieving", screen: "screening", classify: "classifying", matrix: "classifying",
    synthesize: "synthesizing", research_agenda: "synthesizing",
  };

  function emit(runId: string, event: PipelineEvent): void {
    const list = history.get(runId) ?? [];
    list.push(event);
    history.set(runId, list);
    if (event.status === "started") {
      const status = STAGE_STATUS[event.step];
      if (status !== undefined) {
        const existing = store.getRun(runId);
        if (existing && existing.status !== status) store.updateRun({ ...existing, status });
      }
    }
    for (const listener of listeners.get(runId) ?? []) listener(event);
  }

  async function drain(): Promise<void> {
    if (draining) return;
    draining = true;
    try {
      for (;;) {
        const job = jobs.shift();
        if (!job) return;
        try {
          const run = await runPipeline(job.input, (event) => emit(job.id, event), job.profileId);
          // `runPipeline` generates its own id (or uses a caller-supplied `idGen`) — force it
          // back to the id already persisted by `POST /api/runs` so the update lands on the
          // right row regardless of what the pipeline (or a test fake) returned.
          store.updateRun({ ...run, id: job.id });
        } catch (err) {
          // Belt-and-suspenders: runPipeline is documented to never throw, but a queue must
          // never lose a job silently if it somehow does.
          const message = err instanceof Error ? err.message : String(err);
          const existing = store.getRun(job.id);
          const failed: MapRun = existing
            ? { ...existing, status: "failed", error: { class: "unknown", message } }
            : {
                id: job.id,
                created_at: new Date().toISOString(),
                input: job.input,
                taxonomy_version: "",
                model_id: "",
                prompt_hashes: {},
                queries: [],
                candidates_count: 0,
                included_count: 0,
                studies: [],
                gaps: [],
                research_agenda: [],
                status: "failed",
                timings: {},
                error: { class: "unknown", message },
              };
          store.updateRun(failed);
        }
      }
    } finally {
      draining = false;
    }
  }

  return {
    enqueue(id, input, profileId) {
      jobs.push({ id, input, profileId });
      void drain();
    },
    subscribe(runId, listener) {
      const set = listeners.get(runId) ?? new Set();
      set.add(listener);
      listeners.set(runId, set);
      return () => {
        set.delete(listener);
      };
    },
    eventsSoFar(runId) {
      return history.get(runId) ?? [];
    },
  };
}
