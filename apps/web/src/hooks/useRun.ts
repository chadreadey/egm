/**
 * Run state machine (EGM-3 UI half / EGM-11).
 *
 *   idle -> submitting -> running (events streaming) -> done | partial | failed
 *
 * `submit` never throws — a submission failure (400 body-validation, 429 rate limit, 503
 * missing API key, or a network failure) lands in `error` and `state` becomes "failed" so
 * callers only ever need to branch on `state`.
 */
import { useCallback, useRef, useState } from "react";
import type { MapRun, MapRunInput } from "@egm/shared";
import { ApiError, getRun, submitRun, subscribeRunEvents, type ApiErrorBody, type PipelineEvent } from "../api/client";

export type RunState = "idle" | "submitting" | "running" | "done" | "partial" | "failed";

export interface UseRunResult {
  state: RunState;
  run: MapRun | null;
  events: PipelineEvent[];
  error: ApiErrorBody | null;
  /** `provider` is a profile id from `GET /api/providers` (e.g. "groq"); omitted entirely
   * when the caller didn't pick one, so the server falls back to its own default profile. */
  submit: (input: MapRunInput, provider?: string) => Promise<void>;
  /** Load a previously-completed run from the library without re-running the pipeline. */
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

export function useRun(): UseRunResult {
  const [state, setState] = useState<RunState>("idle");
  const [run, setRun] = useState<MapRun | null>(null);
  const [events, setEvents] = useState<PipelineEvent[]>([]);
  const [error, setError] = useState<ApiErrorBody | null>(null);
  const unsubscribeRef = useRef<(() => void) | null>(null);

  const stopStream = useCallback(() => {
    unsubscribeRef.current?.();
    unsubscribeRef.current = null;
  }, []);

  const reset = useCallback(() => {
    stopStream();
    setState("idle");
    setRun(null);
    setEvents([]);
    setError(null);
  }, [stopStream]);

  const loadFinal = useCallback(async (runId: string) => {
    try {
      const fetched = await getRun(runId);
      setRun(fetched);
      if (fetched.status === "done" || fetched.status === "partial" || fetched.status === "failed") {
        setState(fetched.status);
      }
      if (fetched.error) setError(fetched.error);
    } catch (err) {
      setError(toErrorBody(err));
      setState("failed");
    }
  }, []);

  const submit = useCallback(
    async (input: MapRunInput, provider?: string) => {
      stopStream();
      setState("submitting");
      setError(null);
      setRun(null);
      setEvents([]);

      let runId: string;
      try {
        const res = await submitRun(input, provider);
        runId = res.run_id;
      } catch (err) {
        setError(toErrorBody(err));
        setState("failed");
        return;
      }

      setState("running");

      const unsubscribe = subscribeRunEvents(runId, (event) => {
        setEvents((prev) => [...prev, event]);
        if (isTerminalEvent(event)) {
          stopStream();
          void loadFinal(runId);
        }
      });
      unsubscribeRef.current = unsubscribe;
    },
    [stopStream, loadFinal],
  );

  const open = useCallback(
    async (runId: string) => {
      stopStream();
      setState("submitting");
      setError(null);
      setRun(null);
      setEvents([]);
      await loadFinal(runId);
    },
    [stopStream, loadFinal],
  );

  return { state, run, events, error, submit, open, reset };
}
