// Provider-neutral error shape recognized by callStructured.ts's error classifier alongside
// the Anthropic SDK's own typed error classes. `client.send()` can be backed by the real
// Anthropic SDK (which throws `Anthropic.APIError` subclasses — see callStructured.ts) or by
// createOpenAICompatClient (openaiCompat.ts), which speaks plain fetch and has no SDK error
// classes to throw. Rather than have callStructured.ts special-case a second provider by name,
// it recognizes this small structural shape — any thrown error carrying `class` and/or `status`
// fields — so the two error paths map to the same ErrorClass values (see the shared test in
// callStructured.test.ts asserting identical mapping for both).

import type { ErrorClass } from "@egm/shared";

/** `ErrorClass` (from @egm/shared/types.ts, out of scope for this change) plus one class this
 * unit needs internally: a 413 "request too large" response. `@egm/shared`'s `ErrorClass`
 * cannot be edited here, so `request_too_large` never reaches `MapRun` directly — it is mapped
 * onto `"config"` at the callStructured.ts boundary (see `StructuredFailure.class`), with the
 * specific class preserved only as the internal `requestTooLarge` flag callers (screen.ts,
 * classify.ts) use to split-and-retry instead of quarantining on first sight. */
export type InternalErrorClass = ErrorClass | "request_too_large";

export interface ProviderErrorShape {
  status?: number;
  class?: InternalErrorClass;
  /** Provider-declared wait time in milliseconds (from a `Retry-After` header, when the adapter
   * could read one) — takes precedence over parsing the message body for a "try again in Xs"
   * phrase. Never negative; callers cap it themselves (see callStructured.ts's RETRY_AFTER_CAP_MS). */
  retryAfterMs?: number;
}

/** Thrown by createOpenAICompatClient (and usable by any future non-Anthropic adapter) to
 * report a failure in a shape callStructured.ts's classifier recognizes without an instanceof
 * check tied to one SDK. */
export class ProviderApiError extends Error implements ProviderErrorShape {
  readonly status?: number;
  readonly class?: InternalErrorClass;
  readonly retryAfterMs?: number;

  constructor(message: string, opts: { status?: number; class?: InternalErrorClass; retryAfterMs?: number } = {}) {
    super(message);
    this.name = "ProviderApiError";
    if (opts.status !== undefined) this.status = opts.status;
    if (opts.class !== undefined) this.class = opts.class;
    if (opts.retryAfterMs !== undefined) this.retryAfterMs = opts.retryAfterMs;
  }
}

/** True for any thrown value structurally carrying a `class` and/or `status` field — not just
 * `ProviderApiError` instances, so a plain object thrown by a test fake still classifies. */
export function isProviderErrorShape(err: unknown): err is ProviderErrorShape {
  return typeof err === "object" && err !== null && ("class" in err || "status" in err);
}
