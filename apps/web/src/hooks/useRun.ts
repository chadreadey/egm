/**
 * Run state machine (EGM-3 UI half / EGM-11).
 *
 *   idle -> submitting -> running (events streaming) -> done | partial | failed
 *
 * `submit` never throws — a submission failure (400 body-validation, 429 rate limit, 503
 * missing API key, or a network failure) lands in `error` and `state` becomes "failed" so
 * callers only ever need to branch on `state`.
 *
 * Progress bar (feedback: "a stale 'running' state is useless to any user... there needs to be
 * a bar"): every SSE "progress" event is folded, live, into `percent`/`stageLabel`/`stageDone`/
 * `stageTotal`/`elapsedMs` via lib/deriveProgress.ts — see `<RunProgress>`. `elapsedMs` ticks
 * once a second while `state === "running"` so the bar stays live even between events.
 *
 * Reload survival: `open()` resubscribes to the run's SSE stream (rather than only fetching the
 * finished MapRun) whenever the run is still in flight (`retrieving` | `screening` |
 * `classifying` | `synthesizing`) — the queue replays every event seen so far
 * (apps/api/src/queue.ts's `eventsSoFar`), so reopening an in-progress run after a page reload
 * rebuilds the tracker and the progress bar instead of showing a dead "queued"-looking state.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { MapRun, MapRunInput } from "@egm/shared";
import { ApiError, getRun, submitRun, subscribeRunEvents, type ApiErrorBody, type PipelineEvent } from "../api/client";
import { deriveProgress, type DerivedProgress } from "../lib/deriveProgress";

export type RunState = "idle" | "submitting" | "running" | "done" | "partial" | "failed";

/** `MapRun.status` values that mean "still running" — a run in one of these states, seen right
 * after a page load, should resubscribe rather than be treated as finished. */
const IN_PROGRESS_STATUSES: ReadonlySet<MapRun["status"]> = new Set([
  "retrieving",
  "screening",
  "classifying",
  "synthesizing",
]);

export interface UseRunResult {
  state: RunState;
  run: MapRun | null;
  events: PipelineEvent[];
  error: ApiErrorBody | null;
  /** Overall weighted completion percentage (0-100) across every pipeline step — see
   * lib/deriveProgress.ts. Only meaningful while `state` is "submitting" or "running". */
  percent: number;
  /** The current stage in plain words, e.g. "Screening 24 of 78 abstracts". Never a bare
   * spinner — see deriveProgress.ts. */
  stageLabel: string;
  /** The current stage's own `{done, total}`, when a "progress" event has reported one. */
  stageDone?: number;
  stageTotal?: number;
  /** Milliseconds since the run started (its `created_at` when reopened after a reload, or the
   * moment `submit` was called). 0 before any run has started. */
  elapsedMs: number;
  /** `provider` is a profile id from `GET /api/providers` (e.g. "groq"); omitted entirely
   * when the caller didn't pick one, so the server falls back to its own default profile. */
  submit: (input: MapRunInput, provider?: string) => Promise<void>;
  /** Load a previously-completed run from the library without re-running the pipeline — or, for
   * a run still in flight, resubscribe to its event stream so the tracker and progress bar pick
   * up where the run actually is. */
  open: (runId: string) => Promise<void>;
  reset: () => void;
}

function toErrorBody(err: unknown): ApiErrorBody {
  if (err instanceof ApiError) {
    const body: ApiErrorBody = { message: err.message };
    if (err.class !== undefined) body.class = err.class;
    return body;
  }
  return { message: err instanceof Error ? err.message : String(err) };
}

function isTerminalEvent(event: PipelineEvent): boolean {
  return event.status === "failed" || (event.step === "research_agenda" && event.status === "done");
}

const EMPTY_PROGRESS: DerivedProgress = deriveProgress([]);

export function useRun(): UseRunResult {
  const [state, setState] = useState<RunState>("idle");
  const [run, setRun] = useState<MapRun | null>(null);
  const [events, setEvents] = useState<PipelineEvent[]>([]);
  const [error, setError] = useState<ApiErrorBody | null>(null);
  const [progress, setProgress] = useState<DerivedProgress>(EMPTY_PROGRESS);
  const [, forceTick] = useState(0);
  const unsubscribeRef = useRef<(() => void) | null>(null);
  const startedAtRef = useRef<number | null>(null);
  /** Bumped by every submit/open/reset; an async continuation whose token is stale is dropped. */
  const requestRef = useRef(0);

  // Keeps `elapsedMs` live (once a second) while a run is in flight — SSE events alone would
  // otherwise leave the clock frozen during any gap between them (e.g. a slow retrieve query).
  useEffect(() => {
    if (state !== "submitting" && state !== "running") return;
    const id = setInterval(() => forceTick((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, [state]);

  const stopStream = useCallback(() => {
    unsubscribeRef.current?.();
    unsubscribeRef.current = null;
  }, []);

  const reset = useCallback(() => {
    requestRef.current += 1;
    stopStream();
    setState("idle");
    setRun(null);
    setEvents([]);
    setError(null);
    setProgress(EMPTY_PROGRESS);
    startedAtRef.current = null;
  }, [stopStream]);

  const loadFinal = useCallback(async (runId: string, token: number) => {
    try {
      const fetched = await getRun(runId);
      if (token !== requestRef.current) return;
      setRun(fetched);
      if (fetched.status === "done" || fetched.status === "partial" || fetched.status === "failed") {
        setState(fetched.status);
      }
      if (fetched.error) setError(fetched.error);
    } catch (err) {
      if (token !== requestRef.current) return;
      setError(toErrorBody(err));
      setState("failed");
    }
  }, []);

  /** Subscribes to `runId`'s event stream and wires every event into `events`/`progress`,
   * closing out to the finished MapRun once a terminal event arrives. Shared by `submit` (a
   * brand-new run) and `open` (resubscribing to one already in flight). */
  const track = useCallback(
    (runId: string, token: number) => {
      // Never leak a previous subscription: close it before opening the next.
      stopStream();
      const unsubscribe = subscribeRunEvents(runId, (event) => {
        if (token !== requestRef.current) return;
        setEvents((prev) => {
          const next = [...prev, event];
          setProgress(deriveProgress(next));
          return next;
        });
        if (isTerminalEvent(event)) {
          stopStream();
          void loadFinal(runId, token);
        }
      });
      unsubscribeRef.current = unsubscribe;
    },
    [stopStream, loadFinal],
  );

  const submit = useCallback(
    async (input: MapRunInput, provider?: string) => {
      const token = ++requestRef.current;
      stopStream();
      setState("submitting");
      setError(null);
      setRun(null);
      setEvents([]);
      setProgress(EMPTY_PROGRESS);
      startedAtRef.current = Date.now();

      let runId: string;
      try {
        const res = await submitRun(input, provider);
        runId = res.run_id;
      } catch (err) {
        if (token !== requestRef.current) return;
        setError(toErrorBody(err));
        setState("failed");
        return;
      }

      if (token !== requestRef.current) return;
      setState("running");
      track(runId, token);
    },
    [stopStream, track],
  );

  const open = useCallback(
    async (runId: string) => {
      const token = ++requestRef.current;
      stopStream();
      setState("submitting");
      setError(null);
      setRun(null);
      setEvents([]);
      setProgress(EMPTY_PROGRESS);
      startedAtRef.current = null;

      let fetched: MapRun;
      try {
        fetched = await getRun(runId);
      } catch (err) {
        if (token !== requestRef.current) return;
        setError(toErrorBody(err));
        setState("failed");
        return;
      }

      if (token !== requestRef.current) return;
      setRun(fetched);

      if (!IN_PROGRESS_STATUSES.has(fetched.status)) {
        if (fetched.status === "done" || fetched.status === "partial" || fetched.status === "failed") {
          setState(fetched.status);
        }
        if (fetched.error) setError(fetched.error);
        return;
      }

      // Still in flight: use the run's own start time for elapsedMs (not "now" — the run may
      // have been going for a while before this reload), and resubscribe. The queue replays
      // every event seen so far, so the tracker and progress bar rebuild from history rather
      // than starting blank.
      const parsedStart = Date.parse(fetched.created_at);
      startedAtRef.current = Number.isFinite(parsedStart) ? parsedStart : Date.now();
      setState("running");
      track(runId, token);
    },
    [stopStream, track],
  );

  const elapsedMs = startedAtRef.current !== null ? Math.max(0, Date.now() - startedAtRef.current) : 0;

  const result: UseRunResult = {
    state,
    run,
    events,
    error,
    percent: progress.percent,
    stageLabel: progress.stageLabel,
    elapsedMs,
    submit,
    open,
    reset,
  };
  if (progress.stageDone !== undefined) result.stageDone = progress.stageDone;
  if (progress.stageTotal !== undefined) result.stageTotal = progress.stageTotal;
  return result;
}

/** `MapRun.status` values that mean "still running" — exported so `<RunLibrary>` can show the
 * same "in progress" label the reload-resubscribe logic above keys off of. */
export function isRunInProgressStatus(status: MapRun["status"]): boolean {
  return IN_PROGRESS_STATUSES.has(status);
}
