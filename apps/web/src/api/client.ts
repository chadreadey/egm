/**
 * Typed fetch wrappers for the run API (EGM-3 UI half / EGM-11).
 *
 * Governing shapes: apps/api/src/server.ts (routes + status codes) and
 * packages/pipeline/src/orchestrator/runPipeline.ts (`onEvent` payload, mirrored verbatim
 * into the `event: step` SSE frames by apps/api/src/queue.ts + server.ts).
 *
 * `PipelineEvent` is intentionally NOT imported from `@egm/pipeline` — that package is not a
 * dependency of @egm/web (it pulls in the Anthropic SDK and retrieval/LLM stage code that has no
 * business in a browser bundle). The shape is duplicated here, narrowly, matching the source
 * referenced above. A run's taxonomy subject comes from `subjectForRun` in `@egm/shared`.
 */
import type { ErrorClass, MapRun, MapRunInput } from "@egm/shared";

/** Mirrors `PipelineStepName` in packages/pipeline/src/orchestrator/runPipeline.ts. */
export type PipelineStepName = "retrieve" | "screen" | "classify" | "matrix" | "synthesize" | "research_agenda"
  | "pipeline";

/** Mirrors `PipelineEvent` in packages/pipeline/src/orchestrator/runPipeline.ts — the exact
 * JSON payload written by apps/api/src/server.ts as `event: step\ndata: <this>\n\n`. */
export interface PipelineEvent {
  step: PipelineStepName;
  /** "progress" is an interim event — zero or more per step, always between its "started" and
   * "done"/"failed" — carrying `counts: { done, total }` so a stale "running" state can be
   * rendered as an actual progress bar (see lib/deriveProgress.ts / components/RunProgress.tsx)
   * rather than a spinner. */
  status: "started" | "done" | "failed" | "progress";
  counts?: Record<string, number>;
  ms?: number;
}

/** Error body shape used across every route: `{ error: { class?, message } }`. `class` is
 * present on 429 (rate_limit) and 503 (config) responses; 400/404 bodies carry `message`
 * only. Never widen this to a guessed class the server didn't send (FM-7). */
export interface ApiErrorBody {
  class?: ErrorClass | "config";
  message: string;
}

/** Thrown by every client function below. Always carries a real server-supplied message —
 * never a fabricated one. `class` is present only when the server body included it. */
export class ApiError extends Error {
  readonly class?: ErrorClass | "config";
  readonly status: number;

  constructor(status: number, body: ApiErrorBody) {
    super(body.message);
    this.name = "ApiError";
    this.status = status;
    if (body.class !== undefined) this.class = body.class;
  }
}

async function parseErrorBody(res: Response): Promise<ApiErrorBody> {
  try {
    const json: unknown = await res.json();
    if (
      json !== null &&
      typeof json === "object" &&
      "error" in json &&
      json.error !== null &&
      typeof json.error === "object" &&
      "message" in json.error &&
      typeof json.error.message === "string"
    ) {
      const errObj = json.error as { message: string; class?: unknown };
      const body: ApiErrorBody = { message: errObj.message };
      if (typeof errObj.class === "string") body.class = errObj.class as ErrorClass | "config";
      return body;
    }
  } catch {
    // fall through to the generic message below — never invent a cause (FM-7)
  }
  return { message: `request failed with status ${res.status}` };
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new ApiError(0, { message });
  }
  if (!res.ok) {
    const body = await parseErrorBody(res);
    throw new ApiError(res.status, body);
  }
  return (await res.json()) as T;
}

export interface SubmitRunResponse {
  run_id: string;
}

/** `POST /api/runs`. Body is `{ subjects: [...] } | { drug }` plus optional `context` /
 * `analyst_note` / `provider`, per server.ts's `bodySchema`. This client always sends
 * `subjects`. `provider` is a profile id from `GET /api/providers` (e.g. "groq") —
 * omitted entirely when not given, so the server falls back to its own default profile. */
export function submitRun(input: MapRunInput, provider?: string): Promise<SubmitRunResponse> {
  const body: MapRunInput & { provider?: string } = provider ? { ...input, provider } : input;
  return request<SubmitRunResponse>("/api/runs", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** One entry from `GET /api/providers`'s `profiles` array. Mirrors `ProfileListEntry` in
 * packages/pipeline/src/llm/provider.ts — booleans only, never a key value. */
export interface ProviderProfile {
  id: string;
  label: string;
  model?: string;
  available: boolean;
  missing?: string;
}

export interface ProvidersResponse {
  default: string;
  profiles: ProviderProfile[];
}

/** `GET /api/providers` — the list of named model-provider profiles selectable per run, and
 * which one is the server's default. */
export function getProviders(): Promise<ProvidersResponse> {
  return request<ProvidersResponse>("/api/providers");
}

/** `GET /api/runs/:id`. */
export function getRun(id: string): Promise<MapRun> {
  return request<MapRun>(`/api/runs/${encodeURIComponent(id)}`);
}

/** `GET /api/runs` — run library for reopening a previous run without re-running. Workbench
 * only: 401 without workbench access. */
export function listRuns(): Promise<MapRun[]> {
  return request<MapRun[]>("/api/runs");
}

/** `GET /api/featured` — the public example runs (list summaries, same shape as `listRuns`). */
export function listFeaturedRuns(): Promise<MapRun[]> {
  return request<MapRun[]>("/api/featured");
}

export interface SessionResponse {
  /** Whether this browser has workbench access. */
  workbench: boolean;
  /** Whether the server has a workbench password (so sign-in / sign-out exist at all). */
  login: boolean;
}

/** `GET /api/session`. */
export function getSession(): Promise<SessionResponse> {
  return request<SessionResponse>("/api/session");
}

export interface FeedbackInput {
  cell?: string;
  study_ref?: string;
  type: "missed_study" | "misclassified" | "other";
  note: string;
}

/** `POST /api/runs/:id/feedback`. */
export function submitFeedback(id: string, input: FeedbackInput): Promise<unknown> {
  return request<unknown>(`/api/runs/${encodeURIComponent(id)}/feedback`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
}

const RECONNECT_DELAY_MS = 1000;

/**
 * Subscribes to `GET /api/runs/:id/events` (SSE, `event: step` frames). Reconnects on an
 * unexpected drop (network blip, server restart) unless the caller has unsubscribed or the
 * stream ended normally after a terminal event — the server always closes the connection
 * itself once the run reaches a terminal state, so a `close` right after a terminal event
 * is expected, not a drop.
 *
 * Returns an unsubscribe function that stops all reconnect attempts and closes the
 * connection.
 */
export function subscribeRunEvents(
  runId: string,
  onEvent: (event: PipelineEvent) => void,
  onClose?: () => void,
): () => void {
  let closed = false;
  let es: EventSource | undefined;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;

  function connect(): void {
    const source = new EventSource(`/api/runs/${encodeURIComponent(runId)}/events`);
    es = source;

    source.addEventListener("step", (ev) => {
      const raw = (ev as MessageEvent).data as unknown;
      if (typeof raw !== "string") return;
      try {
        const parsed = JSON.parse(raw) as PipelineEvent;
        onEvent(parsed);
      } catch {
        // malformed event frame — never surfaced as an invented error, simply dropped
      }
    });

    source.onerror = () => {
      if (closed) return;
      source.close();
      onClose?.();
      reconnectTimer = setTimeout(() => {
        if (!closed) connect();
      }, RECONNECT_DELAY_MS);
    };
  }

  connect();

  return () => {
    closed = true;
    if (reconnectTimer !== undefined) clearTimeout(reconnectTimer);
    es?.close();
  };
}
