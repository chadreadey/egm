// In-process FIFO job queue, concurrency 1 (EGM-3/EGM-12). Job state lives in memory; the
// persisted status/run lives in SQLite (db.ts) so a restart can still answer GET /api/runs/:id
// for a completed run (an in-flight run is lost on restart — acceptable for M1's single
// in-process queue). SSE subscribers per run id replay events seen so far, then stream live.
//
// This is also where pipeline execution is LOGGED (see `RunLogger` below). Until this unit
// logged, the deployed API emitted a detailed line per HTTP request and not one word about the
// runs themselves: a production run that degraded to `status: "partial"` — three screening
// batches quarantined, 36 of 57 records lost — left no trace outside the run's JSON blob in
// SQLite, so diagnosing it meant opening the run in a browser and reading it by hand.
// Reliability rules 4 and 6 (docs/03-engineering/reliability.md) already require the quarantine
// path to "log the event" and to surface its class "distinctly in logs"; that obligation lands
// here, because the queue is the one place that sees both the event stream and the finished
// `MapRun` (which is where quarantine detail actually lives — see `logQuarantines`).
import type { MapRun, MapRunInput, Study } from "@egm/shared";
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

/** How often (ms) a run's progress is allowed to hit the DB — a batch-level progress event can
 * fire many times a second (a fast/small batch, high concurrency), and writing on every one
 * would be a write storm for a bar the user glances at, not a log. Trailing-edge throttle: the
 * first tick after a quiet period writes immediately, later ticks within the window are dropped
 * except the most recent, which is flushed once the window elapses — so the persisted value is
 * always "the last progress seen", never more than ~500ms stale. */
const PROGRESS_THROTTLE_MS = 500;

interface ProgressThrottleState {
  lastWriteAt: number;
  timer: ReturnType<typeof setTimeout> | undefined;
  pending: { step: string; done: number; total: number } | undefined;
}

/** Per-run bookkeeping that exists only to make the log lines answerable. `startedAt` gives
 * the run-finished line a wall-clock duration (the pipeline's own `timings` only cover the
 * stages, not queue wait or the gaps between them); `loggedStages` bounds stage lines to one
 * per stage per run; `failedStep` remembers which stage emitted the terminal `failed` event,
 * because `MapRun.error` records a class and a message but not the stage it came from. */
interface RunLogState {
  startedAt: number;
  loggedStages: Set<string>;
  failedStep: string | undefined;
}

/** The slice of the Fastify (pino) logger this queue uses — structurally satisfied by
 * `app.log`, which is what server.ts injects, so pipeline lines come out as the same
 * structured JSON as the request lines Railway already ingests. Declared as an interface (and
 * injected, never reached for as a module-level global) so a test can pass a capturing fake
 * and assert on the objects logged instead of scraping stdout. */
export interface RunLogger {
  info(obj: Record<string, unknown>, msg?: string): void;
  warn(obj: Record<string, unknown>, msg?: string): void;
  error(obj: Record<string, unknown>, msg?: string): void;
}

/** Default so every existing `createQueue(store, fn)` call site — production wiring aside, all
 * of the unit tests — keeps working unchanged and stays silent. */
const NOOP_LOGGER: RunLogger = { info() {}, warn() {}, error() {} };

/** Cap on any provider/validator message copied into a log line. A quarantine message can
 * carry a whole zod issue list, which in turn quotes the values the model returned — for the
 * screen/classify stages those values are derived from study text. Truncating keeps the line
 * grep-able and small and keeps bulk source text out of the logs
 * (docs/03-engineering/security-privacy.md: server logs are the only telemetry in M1–M3, and
 * full abstracts are stored for processing, not republished). The failure CLASS is the field
 * that identifies the fault; the message is context. */
const LOG_MESSAGE_MAX = 300;

/** Record ids (PMIDs / NCT ids — public identifiers, no PHI by construction) are logged in
 * full only for a batch this size or smaller. The batched stages run at batch_size 12 by
 * default (and split on a 413), so in practice every quarantine logs its ids and "which 36
 * records did we lose" is answerable from the logs alone; the cap only exists so a future
 * large-batch profile cannot turn one quarantine into a multi-kilobyte log line. `record_count`
 * is always present, so the cost of a quarantine is never invisible. */
const QUARANTINE_IDS_MAX = 20;

function shortMessage(message: string): string {
  return message.length <= LOG_MESSAGE_MAX ? message : `${message.slice(0, LOG_MESSAGE_MAX)}… (truncated)`;
}

/** Size of the needs-review tray at the end of the run. Mirrors the "parked, not excluded"
 * idea in orchestrator/runPipeline.ts, but deliberately measured over the FINISHED run rather
 * than copied from the screen stage's `parked` count: by the end, a classify quarantine has
 * also parked its records for review, and the tray is what a human actually has to work
 * through. `MapRun` has no parked/needs-review count field of its own (@egm/shared, not
 * touched by this change), so it is derived here. */
function countParkedForReview(studies: readonly Study[]): number {
  return studies.filter((s) => s.needs_review === true).length;
}

/** How many runs execute at once. Concurrency 1 was defensible when a run was seconds long;
 * exhaustive retrieval makes a run minutes long, and a second person's run then sits in
 * "queued" for the whole of the first — which reads as a hung app and (observed on 18 September)
 * makes people submit the same run again, adding load rather than waiting.
 *
 * The ceiling that matters is not this process: each run already fans out its own batches
 * (throughput.concurrency, 4 on the claude profile), so N runs put up to 4N model calls in
 * flight against one API account's rate limits. callStructured retries a 429 with backoff, so
 * over-parallelising degrades into waiting rather than failing — but it degrades. 4 is a
 * deliberate middle: two analysts each get a lane immediately, with headroom, and
 * EGM_QUEUE_CONCURRENCY moves it without a deploy if the account's limits say otherwise. */
export const DEFAULT_QUEUE_CONCURRENCY = 4;

export interface QueueOptions {
  /** Max runs executing at once. Default DEFAULT_QUEUE_CONCURRENCY. Values below 1 are clamped
   * to 1 — a queue that drains nothing would silently swallow every run. */
  concurrency?: number;
}

export function createQueue(
  store: Store,
  runPipeline: RunPipelineFn,
  logger: RunLogger = NOOP_LOGGER,
  options: QueueOptions = {},
): Queue {
  const concurrency = Math.max(1, Math.floor(options.concurrency ?? DEFAULT_QUEUE_CONCURRENCY));
  const jobs: Job[] = [];
  const listeners = new Map<string, Set<(event: PipelineEvent) => void>>();
  const history = new Map<string, PipelineEvent[]>();
  const progressThrottle = new Map<string, ProgressThrottleState>();
  const runLogState = new Map<string, RunLogState>();
  /** Runs currently executing. The queue is drained by up to `concurrency` of these at a time;
   * `jobs` remains a plain FIFO, so submission order still decides who starts first. */
  let active = 0;

  // Persist the coarse stage so GET /api/runs/:id reflects an in-flight run — without this a
  // paced run reads as "queued" for its entire duration (observed on the first live run).
  const STAGE_STATUS: Record<string, MapRun["status"]> = {
    retrieve: "retrieving", screen: "screening", classify: "classifying", matrix: "classifying",
    synthesize: "synthesizing", research_agenda: "synthesizing",
  };

  // `MapRun.timings` is a plain `Record<string, number>` (@egm/shared/types.ts, out of scope for
  // this change) — progress is folded into it as `progress_<step>_done` / `progress_<step>_total`
  // rather than adding new MapRun fields, the same trick runPipeline.ts already uses for
  // `timings.model_retries` / `timings.throughput_*`.
  function writeProgress(runId: string, step: string, done: number, total: number): void {
    const existing = store.getRun(runId);
    if (!existing) return;
    const timings = { ...existing.timings, [`progress_${step}_done`]: done, [`progress_${step}_total`]: total };
    store.updateRun({ ...existing, timings });
  }

  function scheduleProgressWrite(runId: string, step: string, done: number, total: number): void {
    const now = Date.now();
    let state = progressThrottle.get(runId);
    if (!state) {
      state = { lastWriteAt: 0, timer: undefined, pending: undefined };
      progressThrottle.set(runId, state);
    }

    if (now - state.lastWriteAt >= PROGRESS_THROTTLE_MS) {
      if (state.timer) clearTimeout(state.timer);
      state.timer = undefined;
      state.pending = undefined;
      state.lastWriteAt = now;
      writeProgress(runId, step, done, total);
      return;
    }

    // Within the throttle window: remember this value (overwriting any earlier one still
    // pending) and, if nothing is scheduled yet, schedule the trailing flush.
    state.pending = { step, done, total };
    if (state.timer === undefined) {
      const delay = PROGRESS_THROTTLE_MS - (now - state.lastWriteAt);
      state.timer = setTimeout(() => {
        const s = progressThrottle.get(runId);
        if (!s || !s.pending) return;
        const { step: pStep, done: pDone, total: pTotal } = s.pending;
        s.timer = undefined;
        s.pending = undefined;
        s.lastWriteAt = Date.now();
        writeProgress(runId, pStep, pDone, pTotal);
      }, delay);
    }
  }

  function clearProgressThrottle(runId: string): void {
    const state = progressThrottle.get(runId);
    if (state?.timer) clearTimeout(state.timer);
    progressThrottle.delete(runId);
  }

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
    if (event.status === "progress" && event.counts) {
      const { done, total } = event.counts;
      if (typeof done === "number" && typeof total === "number") {
        scheduleProgressWrite(runId, event.step, done, total);
      }
    }
    // Deliberately NOT logged: "progress" (fires many times a second — the same reason the DB
    // writes above are throttled; a progress bar is not a log) and "started" (it carries no
    // counts, and the previous stage's done line plus this one's already bracket the stage).
    // Stage "done"/"failed" IS logged, at most once per stage per run (`loggedStages`), because
    // a stalled or degraded run's first question is "which stage, how long, how many" — the
    // exact question the deployed API could not answer. Six stages means at most six lines per
    // run: bounded, and cheap next to one request line per HTTP call.
    if (event.status === "done" || event.status === "failed") {
      const state = runLogState.get(runId);
      if (state !== undefined && !state.loggedStages.has(event.step)) {
        state.loggedStages.add(event.step);
        if (event.status === "failed") state.failedStep = event.step;
        logger.info(
          {
            event: "pipeline_stage",
            run_id: runId,
            stage: event.step,
            outcome: event.status,
            ...(event.ms !== undefined ? { ms: event.ms } : {}),
            // Stage counts are the pipeline's own small numeric record (included / parked /
            // quarantined / cells / items) — numbers only, never record text.
            ...(event.counts !== undefined ? { counts: event.counts } : {}),
          },
          `pipeline stage ${event.step} ${event.status}`,
        );
      }
    }
    for (const listener of listeners.get(runId) ?? []) listener(event);
  }

  /** One WARN line per quarantined batch (reliability rule 5 / ADR-003: quarantine, never a
   * silent drop). This reads the finished `MapRun` rather than the event stream on purpose —
   * `PipelineEvent` carries only a `quarantined` COUNT on a stage's done event, so the stage,
   * class, message and record ids exist nowhere else in this process. That is exactly why the
   * production "partial" run was invisible in the logs. */
  function logQuarantines(runId: string, run: MapRun): void {
    for (const q of run.quarantined_batches ?? []) {
      logger.warn(
        {
          event: "pipeline_batch_quarantined",
          run_id: runId,
          stage: q.stage,
          error_class: q.class,
          message: shortMessage(q.message),
          // The prompt hash, not the prompt: enough to correlate with the run's
          // `prompt_hashes`, none of the prompt text itself.
          prompt_hash: q.prompt_hash,
          record_count: q.record_ids.length,
          ...(q.record_ids.length <= QUARANTINE_IDS_MAX ? { record_ids: q.record_ids } : {}),
        },
        `pipeline batch quarantined in ${q.stage}`,
      );
    }
  }

  async function runJob(job: Job): Promise<void> {
    const logState: RunLogState = { startedAt: Date.now(), loggedStages: new Set(), failedStep: undefined };
    runLogState.set(job.id, logState);
    // Logged when the job actually starts executing, not when it was enqueued — with
    // concurrency 1 the gap between the two is real, and this line is what dates the run in
    // the log. `model_id` is resolved inside the pipeline (from the profile) and is still
    // empty on the freshly inserted row here, so it is reported on the finish line instead;
    // the profile id is what identifies the provider at this point.
    logger.info(
      {
        event: "run_started",
        run_id: job.id,
        profile_id: job.profileId,
        // Subjects are drug names (public molecules, no PHI by construction — see
        // security-privacy.md). `context` and `analyst_note` are free text typed by the
        // user, so only their shape is logged, never their content.
        subjects: job.input.subjects,
        subject_count: job.input.subjects.length,
        context_chars: job.input.context?.length ?? 0,
        has_analyst_note: job.input.analyst_note !== undefined,
        queue_depth: jobs.length,
      },
      "run started",
    );
    try {
      const run = await runPipeline(job.input, (event) => emit(job.id, event), job.profileId);
      // `runPipeline` generates its own id (or uses a caller-supplied `idGen`) — force it
      // back to the id already persisted by `POST /api/runs` so the update lands on the
      // right row regardless of what the pipeline (or a test fake) returned.
      store.updateRun({ ...run, id: job.id });

      // Quarantines first, so the lines that explain a "partial" precede the line that
      // reports it.
      logQuarantines(job.id, run);
      const finished = {
        run_id: job.id,
        status: run.status,
        profile_id: job.profileId,
        ...(run.model_id ? { model_id: run.model_id } : {}),
        ms: Date.now() - logState.startedAt,
        // The counts that decide whether a run was worth anything. `quarantined_batches`
        // and `parked_for_review` are the two that turn a bare "partial" into a diagnosis.
        candidates: run.candidates_count,
        included: run.included_count,
        parked_for_review: countParkedForReview(run.studies),
        quarantined_batches: (run.quarantined_batches ?? []).length,
        gaps: run.gaps.length,
      };
      if (run.status === "failed") {
        // `runPipeline` reports a stage failure by RETURNING a failed run (it is documented
        // never to throw), so this — not the catch below — is the path a real failed run
        // takes. Same counts, plus the class/message and the stage that emitted the
        // terminal event (FM-7: name the class, never guess a cause).
        logger.error(
          {
            event: "run_failed",
            ...finished,
            error_class: run.error?.class ?? "unknown",
            message: shortMessage(run.error?.message ?? ""),
            ...(logState.failedStep !== undefined ? { stage: logState.failedStep } : {}),
          },
          "run failed",
        );
      } else if (run.status === "partial") {
        // WARN, not INFO: a partial run silently dropped records and is the case that went
        // unnoticed in production.
        logger.warn({ event: "run_finished", ...finished }, "run finished (partial)");
      } else {
        logger.info({ event: "run_finished", ...finished }, "run finished");
      }
    } catch (err) {
      // Belt-and-suspenders: runPipeline is documented to never throw, but a queue must
      // never lose a job silently if it somehow does.
      const message = err instanceof Error ? err.message : String(err);
      // Subscribers must learn about this — a DB-only failure leaves the UI's progress bar
      // waiting forever (observed on the first hosted run).
      emit(job.id, { step: "pipeline", status: "failed", counts: {}, message });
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
      // The crash path: an exception out of `runPipeline` is a bug or a missing runtime
      // file, not a pipeline-reported failure, so there are no counts to report — only the
      // class (necessarily "unknown", matching the persisted row) and the message.
      logger.error(
        {
          event: "run_failed",
          run_id: job.id,
          status: "failed",
          profile_id: job.profileId,
          ms: Date.now() - logState.startedAt,
          error_class: "unknown",
          message: shortMessage(message),
          threw: true,
        },
        "run failed (pipeline threw)",
      );
    } finally {
      // Drop any pending trailing-flush timer for this run now that its final status is
      // persisted — a late timer firing afterward would just re-merge a stale progress_*
      // value into the finished run's timings for no benefit.
      clearProgressThrottle(job.id);
      runLogState.delete(job.id);
    }
  }

  /** Starts jobs until the concurrency ceiling is reached or the queue is empty. Each finished
   * job pumps again, so a freed lane is refilled immediately rather than at the next enqueue.
   * `runJob` never rejects (its own try/catch persists a failed run), but `.catch` is kept so a
   * future throw cannot take the process down with an unhandled rejection and silently stop the
   * queue draining. */
  function pump(): void {
    while (active < concurrency && jobs.length > 0) {
      const job = jobs.shift() as Job;
      active += 1;
      void runJob(job)
        .catch((err: unknown) => {
          logger.error(
            { event: "queue_worker_failed", run_id: job.id, message: err instanceof Error ? err.message : String(err) },
            "queue worker failed",
          );
        })
        .finally(() => {
          active -= 1;
          pump();
        });
    }
  }

  return {
    enqueue(id, input, profileId) {
      jobs.push({ id, input, profileId });
      pump();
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
