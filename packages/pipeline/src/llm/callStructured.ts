// The uniform validation path (reliability rules 3, 4, 5, 6 / ADR-003). Every attempt walks one
// recovery ladder, cheapest rung first, and only ever reports schema-valid data as success:
//
//   1. parse the response text as written, validate with zod                 -> success
//   2. if that failed and the text is ```-fenced, parse the fence's contents -> success
//   3. if nothing parsed whole, salvage the contiguous prefix of schema-valid records, when the
//      caller declared a `salvage` spec (salvage.ts `salvageValidatedPrefix`)  -> partial
//   4. re-ask exactly once, with the validator error appended to the user turn (rules 5)
//   5. still failing -> quarantine (never throw, never silently drop)
//
// Rungs 2 and 3 are why the ladder is shaped this way. A live run lost 36 of 57 records to three
// batches quarantined on `parse_error: Unexpected token '`', "```json\n{"`: the model fenced its
// JSON (twice, re-ask included), and salvage was gated behind `stop_reason === "max_tokens"`, so
// a fenced-but-COMPLETE response — a formatting failure, not a truncation — never reached the
// one path that would have recovered every record in it. Salvage is therefore keyed on "did not
// parse", not on "was truncated"; truncation is just the most common way to land there.
//
// Whole-document JSON that parses but fails the schema skips rung 3 and goes straight to the
// re-ask: the model answered completely in the wrong shape, and the validator error can still
// get the whole batch back — salvaging a prefix there would trade recoverable records for a
// partial run.
//
// Error copy must NAME the failure class, never guess a cause (FM-7). An unwrapped fence is not
// a failure and is never reported as one.
//
// Transient-failure handling (a live Groq free-tier run surfaced this): a 429/5xx/timeout on
// `client.send()` is NOT a validation failure — quarantining it on first sight throws away a
// batch that would have succeeded on retry. `attempt()` below retries the SEND itself (not the
// re-ask cycle) up to `maxRetries` times with jittered backoff, honoring a provider-declared
// wait (Retry-After header, or a "try again in Xs" message) when present. Only once retries are
// exhausted does the failure fall through to the existing quarantine path. A 413 ("request too
// large") is different in kind — retrying the SAME request only fails again — so it is never
// retried here; it is reported immediately via `requestTooLarge` so the batched stages
// (screen.ts, classify.ts) can split the batch and retry the halves instead.

import { createHash } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import type { z } from "zod";
import type { ErrorClass } from "@egm/shared";
import type { ModelClient, ReasoningEffort, SendParams } from "./client.js";
import { isProviderErrorShape, type InternalErrorClass } from "./providerError.js";
import { salvageValidatedPrefix, unwrapJsonCodeFence } from "./salvage.js";

export interface SalvageSpec {
  arrayKey: string;
  item: z.ZodTypeAny;
}

export interface CallStructuredParams<T> {
  client: ModelClient;
  schema: z.ZodType<T>;
  /** Stable system prefix (cached — see client.ts). Part of the prompt hash. */
  system: string;
  /** The task-specific user turn. Part of the prompt hash. */
  user: string;
  temperature?: number;
  maxTokens: number;
  /** Reasoning budget hint passed through to the model client (see client.ts). */
  effort?: ReasoningEffort;
  /** Last-resort recovery for a response that would not parse as a whole document — a
   * max_tokens truncation above all, but any unparseable response reaches it: the batch array's
   * key and the schema each recovered item must pass. Recovery keeps the contiguous prefix of
   * valid items (see
   * salvage.ts `salvageValidatedPrefix`); if none survive, the call is a parse_error. Declared as
   * data rather than a callback so no caller can return an unchecked object as success. */
  salvage?: SalvageSpec;
  /** Max additional attempts (beyond the first) for a retryable send failure (rate_limit,
   * upstream_5xx, timeout). Default 4 — a batch survives up to 5 total sends before it can be
   * quarantined for a transient reason. 0 disables retrying entirely. */
  maxRetries?: number;
  /** Injectable sleep, so tests never wait on real timers. Defaults to a real `setTimeout`. */
  sleep?: (ms: number) => Promise<void>;
  /** Injectable jitter source (must return a value in [0, 1)). Defaults to `Math.random`. */
  random?: () => number;
}

export interface StructuredSuccess<T> {
  ok: true;
  partial?: false;
  value: T;
  prompt_hash: string;
  raw: string;
  /** Count of retried `client.send()` calls across every attempt (first ask + re-ask) that led
   * to this result — for run provenance (see runPipeline.ts's `timings.model_retries`). 0 when
   * every send succeeded first try. */
  retries: number;
}

export interface StructuredPartial<T> {
  ok: true;
  partial: true;
  value: Partial<T>;
  prompt_hash: string;
  raw: string;
  retries: number;
}

export interface StructuredFailure {
  ok: false;
  class: ErrorClass;
  quarantine: true;
  raw: string;
  prompt_hash: string;
  /** States the failure class in plain words — never a guessed cause (FM-7). */
  message: string;
  retries: number;
  /** True when the underlying failure was a 413 ("request too large") — `class` above is
   * already mapped to `"config"` (the closest fit in @egm/shared's `ErrorClass`, which this
   * unit cannot edit) for anything that reaches `MapRun`, but callers that can still act on the
   * more specific condition (screen.ts / classify.ts splitting a batch) check this flag rather
   * than trying to recover it from `class` or from `message` text. */
  requestTooLarge?: boolean;
}

export type StructuredResult<T> = StructuredSuccess<T> | StructuredPartial<T> | StructuredFailure;

/** sha256 of the system + user template, for run provenance (MapRun.prompt_hashes). Stable
 * across calls with the same template; changes whenever either template string changes. */
export function promptHash(system: string, user: string): string {
  return createHash("sha256").update(system).update(" ").update(user).digest("hex");
}

function extractText(message: Anthropic.Message): string {
  return message.content
    .filter((block): block is Anthropic.TextBlock => block.type === "text")
    .map((block) => block.text)
    .join("");
}

/** Classifies a thrown `client.send()` error into the internal class space (ErrorClass plus
 * `"request_too_large"` — see providerError.ts). Anthropic SDK error classes are matched by
 * `instanceof`; the OpenAI-compatible adapter (openaiCompat.ts) and any future non-Anthropic
 * client instead throw the provider-neutral `ProviderErrorShape` (a plain `class`/`status`
 * shape recognized structurally below) so both paths land on the same values here. */
function classifyError(err: unknown): InternalErrorClass | null {
  if (err instanceof Anthropic.RateLimitError) return "rate_limit";
  if (err instanceof Anthropic.APIConnectionTimeoutError) return "timeout";
  if (err instanceof Anthropic.InternalServerError) return "upstream_5xx";
  if (err instanceof Anthropic.APIError) {
    if (err.status === 413) return "request_too_large";
    if (typeof err.status === "number" && err.status >= 500) return "upstream_5xx";
    return "unknown";
  }
  if (err instanceof Anthropic.APIConnectionError) return "unknown";
  if (isProviderErrorShape(err)) {
    if (err.class) return err.class;
    if (typeof err.status === "number") {
      if (err.status === 429) return "rate_limit";
      if (err.status === 413) return "request_too_large";
      if (err.status >= 500) return "upstream_5xx";
    }
    return "unknown";
  }
  return null;
}

const RETRYABLE_CLASSES: ReadonlySet<InternalErrorClass> = new Set(["rate_limit", "upstream_5xx", "timeout"]);

/** Provider-declared wait time is capped here regardless of source (header or message text) —
 * a misbehaving provider asking for an hour-long wait must not stall a batch that long. */
const RETRY_AFTER_CAP_MS = 90_000;

const DEFAULT_MAX_RETRIES = 4;

async function defaultSleep(ms: number): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, ms));
}

function defaultRandom(): number {
  return Math.random();
}

/** Reads a provider-declared retry wait off the thrown error: `retryAfterMs` on the
 * provider-neutral shape (openaiCompat.ts reads this from a `Retry-After` header), else a
 * `"try again in <seconds>s"` phrase in the error message (Groq's free-tier 429 body — the
 * pattern that motivated this unit). Returns null when neither is present, in which case the
 * caller falls back to jittered exponential backoff. Always capped at RETRY_AFTER_CAP_MS. */
function providerRetryAfterMs(err: unknown): number | null {
  if (isProviderErrorShape(err) && typeof err.retryAfterMs === "number" && Number.isFinite(err.retryAfterMs)) {
    return Math.min(Math.max(err.retryAfterMs, 0), RETRY_AFTER_CAP_MS);
  }
  // The Anthropic SDK's APIError carries the response headers as a plain
  // `Record<string, string | null | undefined>` (its own `Headers` type — NOT the DOM `Headers`
  // class; there is no `.get()`). openaiCompat.ts has no SDK error class of its own — it reads
  // the real `Headers` object itself and reports the result via `retryAfterMs` above instead.
  if (err instanceof Anthropic.APIError && err.headers) {
    const headerVal = err.headers["retry-after"];
    if (headerVal !== null && headerVal !== undefined) {
      const secs = Number(headerVal);
      if (Number.isFinite(secs) && secs >= 0) return Math.min(secs * 1000, RETRY_AFTER_CAP_MS);
    }
  }
  const message = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  const match = /try again in ([\d.]+)\s*s/i.exec(message);
  if (match) {
    const secs = Number(match[1]);
    if (Number.isFinite(secs) && secs >= 0) return Math.min(secs * 1000, RETRY_AFTER_CAP_MS);
  }
  return null;
}

/** Jittered exponential backoff for when the provider gave no explicit wait hint: doubles from
 * a 500ms base each retry (capped at 16s before jitter), halved-to-full jitter so concurrent
 * batches don't retry in lockstep. */
function backoffMs(retryNumber: number, random: () => number): number {
  const base = Math.min(500 * 2 ** (retryNumber - 1), 16_000);
  return Math.floor(base * (0.5 + random() * 0.5));
}

interface AttemptOutcome<T> {
  kind: "success" | "partial" | "parse_error" | "validation_error" | "sdk_error";
  value?: T;
  partialValue?: Partial<T>;
  raw: string;
  errorMessage: string;
  sdkClass?: ErrorClass;
  requestTooLarge?: boolean;
  retries: number;
}

interface RetryConfig {
  maxRetries: number;
  sleep: (ms: number) => Promise<void>;
  random: () => number;
}

/** Sends one request, retrying transient failures (rate_limit/upstream_5xx/timeout) in place up
 * to `retry.maxRetries` times before giving up. A `request_too_large` failure is never retried —
 * it is returned immediately (`requestTooLarge: true`) since retrying the identical request
 * cannot succeed. */
async function sendWithRetry(
  client: ModelClient,
  params: SendParams,
  retry: RetryConfig,
): Promise<
  | { ok: true; message: Anthropic.Message; retries: number }
  | { ok: false; retries: number; sdkClass: ErrorClass; requestTooLarge?: boolean; errorMessage: string }
> {
  let retries = 0;
  for (;;) {
    try {
      const message = await client.send(params);
      return { ok: true, message, retries };
    } catch (err) {
      const cls = classifyError(err);
      const errMessage = err instanceof Error ? err.message : String(err);

      if (cls === "request_too_large") {
        return {
          ok: false,
          retries,
          sdkClass: "config",
          requestTooLarge: true,
          errorMessage: `Model call failed: request too large: ${errMessage}`,
        };
      }

      const retryable = cls !== null && RETRYABLE_CLASSES.has(cls);
      if (retryable && retries < retry.maxRetries) {
        retries += 1;
        const wait = providerRetryAfterMs(err) ?? backoffMs(retries, retry.random);
        await retry.sleep(wait);
        continue;
      }

      const publicClass: ErrorClass = cls ?? "unknown";
      const retrySuffix = retries > 0 ? ` after ${retries} ${retries === 1 ? "retry" : "retries"}` : "";
      return {
        ok: false,
        retries,
        sdkClass: publicClass,
        errorMessage: cls
          ? `Model call failed with class "${publicClass}"${retrySuffix}: ${errMessage}`
          : `Model call failed with an unrecognized error class${retrySuffix}: ${errMessage}`,
      };
    }
  }
}

async function attempt<T>(
  client: ModelClient,
  schema: z.ZodType<T>,
  system: string,
  user: string,
  temperature: number | undefined,
  maxTokens: number,
  effort: ReasoningEffort | undefined,
  salvage: SalvageSpec | undefined,
  retry: RetryConfig,
): Promise<AttemptOutcome<T>> {
  const sent = await sendWithRetry(
    client,
    { system, user, temperature: temperature ?? 0, maxTokens, ...(effort !== undefined ? { effort } : {}) },
    retry,
  );

  if (!sent.ok) {
    return {
      kind: "sdk_error",
      raw: "",
      sdkClass: sent.sdkClass,
      ...(sent.requestTooLarge ? { requestTooLarge: true } : {}),
      errorMessage: sent.errorMessage,
      retries: sent.retries,
    };
  }

  const message = sent.message;
  const raw = extractText(message);
  const retries = sent.retries;
  const truncated = message.stop_reason === "max_tokens";

  // Rungs 1 and 2 of the ladder: parse the response as it stands, then — only if that failed and
  // the response is fenced — parse the fence's contents. Unwrapping a fence is a formatting fix,
  // not an error path: when the block inside is complete and valid, this is an ordinary success
  // and nothing is reported (FM-7 — error copy is for actual failures).
  const unfenced = unwrapJsonCodeFence(raw);
  // A `max_tokens` response is truncated by definition and drops straight to salvage, exactly as
  // before. It skips rungs 1 and 2 on purpose: if the cap happened to fall just past a closing
  // brace, a short batch would parse and validate as a whole document, and reporting it as a full
  // success would hide a truncated run that must be marked `partial`.
  const candidates = truncated ? [] : unfenced === null ? [raw] : [raw, unfenced];
  // The parse error carried forward is the LAST candidate's: with a fence present, the raw text's
  // error is always about the backtick, while the block's own error is what actually stopped us.
  let parseErrorMessage = "";

  for (const candidate of candidates) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(candidate);
    } catch (err) {
      parseErrorMessage = err instanceof Error ? err.message : String(err);
      continue;
    }

    const result = schema.safeParse(parsed);
    if (result.success) {
      return { kind: "success", value: result.data, raw, errorMessage: "", retries };
    }
    // Whole-document JSON that does not match the schema stops here rather than dropping to
    // salvage: the model returned a complete answer of the wrong shape, and the re-ask carrying
    // the validator error (rung 4) can still get the whole batch back. Salvaging a prefix here
    // would trade recoverable records for a partial run.
    return {
      kind: "validation_error",
      raw,
      errorMessage: `Response failed schema validation (validation_error): ${result.error.message}`,
      retries,
    };
  }

  // Rung 3: nothing parsed as a whole document — a truncation (stop_reason "max_tokens") or a
  // response mangled some other way. Recover the contiguous prefix of schema-valid records when
  // the caller declared a salvage spec (reliability rule 4). A salvaged prefix is reported as
  // `partial`, never as full success, and every record in it has passed `salvage.item`.
  // Salvage reads the unwrapped block when there was one, so a fenced truncation salvages too.
  let invalidNote = "";
  if (salvage) {
    const salvaged = salvageValidatedPrefix(unfenced ?? raw, salvage.arrayKey, salvage.item);
    if (salvaged.items.length > 0) {
      const partialValue = { [salvage.arrayKey]: salvaged.items } as Partial<T>;
      return { kind: "partial", partialValue, raw, errorMessage: "", retries };
    }
    if (salvaged.stoppedAt) invalidNote = ` The first recovered record failed schema validation: ${salvaged.stoppedAt.error}`;
  }

  return {
    kind: "parse_error",
    raw,
    errorMessage: truncated
      ? `Response hit the max_tokens limit (stop_reason: "max_tokens") and could not be salvaged into any complete, valid records — this is a parse_error, not a timeout.${invalidNote}`
      : `Response was not valid JSON (parse_error): ${parseErrorMessage}${invalidNote}`,
    retries,
  };
}

export async function callStructured<T>(params: CallStructuredParams<T>): Promise<StructuredResult<T>> {
  const { client, schema, system, user, temperature, maxTokens, effort, salvage } = params;
  const hash = promptHash(system, user);
  const retry: RetryConfig = {
    maxRetries: params.maxRetries ?? DEFAULT_MAX_RETRIES,
    sleep: params.sleep ?? defaultSleep,
    random: params.random ?? defaultRandom,
  };

  const first = await attempt(client, schema, system, user, temperature, maxTokens, effort, salvage, retry);

  if (first.kind === "success") {
    return { ok: true, value: first.value as T, prompt_hash: hash, raw: first.raw, retries: first.retries };
  }
  if (first.kind === "partial") {
    return {
      ok: true,
      partial: true,
      value: first.partialValue as Partial<T>,
      prompt_hash: hash,
      raw: first.raw,
      retries: first.retries,
    };
  }
  if (first.kind === "sdk_error") {
    return {
      ok: false,
      class: first.sdkClass ?? "unknown",
      quarantine: true,
      raw: first.raw,
      prompt_hash: hash,
      message: first.errorMessage,
      retries: first.retries,
      ...(first.requestTooLarge ? { requestTooLarge: true } : {}),
    };
  }

  // parse_error or validation_error on the first attempt: re-ask exactly once with the
  // validator error appended to the user turn (reliability rule 5).
  const reaskUser = `${user}\n\nYour previous response was invalid (${first.errorMessage}). Return corrected, complete, valid JSON only — no other text.`;
  const second = await attempt(client, schema, system, reaskUser, temperature, maxTokens, effort, salvage, retry);
  const totalRetries = first.retries + second.retries;

  if (second.kind === "success") {
    return { ok: true, value: second.value as T, prompt_hash: hash, raw: second.raw, retries: totalRetries };
  }
  if (second.kind === "partial") {
    return {
      ok: true,
      partial: true,
      value: second.partialValue as Partial<T>,
      prompt_hash: hash,
      raw: second.raw,
      retries: totalRetries,
    };
  }
  if (second.kind === "sdk_error") {
    return {
      ok: false,
      class: second.sdkClass ?? "unknown",
      quarantine: true,
      raw: second.raw,
      prompt_hash: hash,
      message: second.errorMessage,
      retries: totalRetries,
      ...(second.requestTooLarge ? { requestTooLarge: true } : {}),
    };
  }

  // Second failure: quarantine. Never throw, never silently drop (reliability rule 5).
  const failureClass: ErrorClass = second.kind === "validation_error" ? "validation_error" : "parse_error";
  return {
    ok: false,
    class: failureClass,
    quarantine: true,
    raw: second.raw,
    prompt_hash: hash,
    message: second.errorMessage,
    retries: totalRetries,
  };
}

// ---------------------------------------------------------------------------
// Token-bucket pacing (deliverable 3): per-profile `tokens_per_minute` hints (provider.ts) are
// enforced here, in front of `client.send()`, so a run under a tight budget (Groq free tier:
// 8,000 TPM) paces itself instead of bursting every batch at once and drawing a 429 that then
// has to be waited out anyway. Estimate = the caller's `maxTokens` (output budget, already
// sized by budget.ts's maxTokensFor) plus ~chars/4 for the system+user prompt — cheap and
// deliberately approximate; the goal is to make 429s rare, not to account exactly.
// ---------------------------------------------------------------------------

export interface ModelTokenBucketOptions {
  /** Provider's tokens-per-minute budget (e.g. provider.ts's `throughput.tokens_per_minute`). */
  tokensPerMinute: number;
  /** Injectable clock, so tests can fake elapsed time without waiting on it. Defaults to `Date.now`. */
  now?: () => number;
  /** Injectable sleep — tests MUST pass a fake here to avoid waiting on real timers. Defaults to
   * a real `setTimeout`. */
  sleep?: (ms: number) => Promise<void>;
}

function estimatePromptTokens(system: string, user: string): number {
  return Math.ceil((system.length + user.length) / 4);
}

/**
 * Wraps a `ModelClient` with a simple fixed-window token-bucket limiter: each `send()` first
 * reserves `maxTokens + ~chars/4` tokens against the current 60s window, sleeping until the
 * window rolls over when the reservation would exceed `tokensPerMinute`. A single request whose
 * own estimate exceeds the whole budget is let through once the bucket is empty (rather than
 * looping forever) — that request is oversized rather than merely making the run wait, and
 * 413-handling (see openaiCompat.ts / screen.ts / classify.ts) is what actually shrinks it.
 */
export function withTokenBucketPacing(client: ModelClient, options: ModelTokenBucketOptions): ModelClient {
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? defaultSleep;
  const windowMs = 60_000;
  let windowStart = now();
  let used = 0;

  async function reserve(tokens: number): Promise<void> {
    for (;;) {
      const t = now();
      if (t - windowStart >= windowMs) {
        windowStart = t;
        used = 0;
      }
      if (used === 0 || used + tokens <= options.tokensPerMinute) {
        used += tokens;
        return;
      }
      const waitMs = windowStart + windowMs - t;
      await sleep(Math.max(0, waitMs));
    }
  }

  return {
    model: client.model,
    cacheDir: client.cacheDir,
    async send(sendParams: SendParams): Promise<Anthropic.Message> {
      const estimate = sendParams.maxTokens + estimatePromptTokens(sendParams.system, sendParams.user);
      await reserve(estimate);
      return client.send(sendParams);
    },
  };
}
