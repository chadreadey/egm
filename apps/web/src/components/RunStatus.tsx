import type { ApiErrorBody } from "../api/client";

/**
 * Names each error class in plain words (FM-7: never a guessed cause). `unknown` — and any
 * class the server didn't send — falls back to the server's own message, verbatim.
 */
const ERROR_COPY: Partial<Record<string, string>> = {
  rate_limit: "The literature service is rate-limiting us — wait a minute and retry",
  upstream_5xx: "PubMed or ClinicalTrials.gov returned a server error — retry",
  circuit_open: "Too many consecutive failures reaching NCBI; paused for a cooldown — retry shortly",
  timeout: "A request timed out — retry",
  parse_error: "The model returned malformed output; affected batches were quarantined — results are partial",
  validation_error: "The model returned malformed output; affected batches were quarantined — results are partial",
};

/** Config errors carry the exact missing variable in the server message — surface it, don't paraphrase. */
function configCopy(message: string): string {
  // An exhausted provider account (openaiCompat.ts names the host and the fix) is not a
  // missing setting — wrapping it in ".env" advice would point at the wrong fix.
  // Likewise a provider's own rejection of the request (an HTTP status in the text, e.g. an
  // unsupported parameter for that model) is a code or model problem, not a missing setting.
  if (/no credits|quota|billing|endpoint returned \d{3}|\(\d{3}\)/i.test(message)) return message;
  return `Server is missing a model provider setting (${message}). Set it in .env and restart.`;
}

export function errorCopy(error: ApiErrorBody): string {
  if (error.class === "config") return configCopy(error.message);
  if (error.class !== undefined) {
    const known = ERROR_COPY[error.class];
    if (known !== undefined) return known;
  }
  return error.message;
}

export interface RunStatusProps {
  /** "failed" renders the error banner; "partial" renders the quarantine banner. */
  status: "failed" | "partial";
  error?: ApiErrorBody;
  /** `run.quarantined_batches?.length` — shown on the partial banner. */
  quarantinedCount?: number;
  /** Where the needs-review tray lives on the page (an in-page anchor). */
  needsReviewHref?: string;
  /** When given, the link switches to the needs-review tab instead of jumping to an anchor. */
  onShowNeedsReview?: () => void;
}

/**
 * The failure/partial banner (EGM-11, FM-7). A failed run names its `error.class` in plain
 * words and the recovery action; a partial run reports how many LLM batches were
 * quarantined and links to where to review them — it is never silently treated as "done".
 */
export function RunStatus({ status, error, quarantinedCount, needsReviewHref = "#needs-review-tray", onShowNeedsReview }: RunStatusProps) {
  if (status === "failed") {
    return (
      <div role="alert" className="font-sans text-sm border border-error bg-error-bg text-error-ink rounded-sm px-3 py-2">
        {error ? errorCopy(error) : "The run failed for an unknown reason."}
      </div>
    );
  }

  const count = quarantinedCount ?? 0;
  return (
    <div role="status" className="font-sans text-sm border border-gap bg-gap-bg text-gap rounded-sm px-3 py-2">
      <p>
        Results are partial — {count} batch{count === 1 ? "" : "es"} of model output failed validation twice and{" "}
        {count === 1 ? "was" : "were"} quarantined for review.
      </p>
      <a
        href={needsReviewHref}
        onClick={
          onShowNeedsReview
            ? (e) => {
                e.preventDefault();
                onShowNeedsReview();
              }
            : undefined
        }
        className="underline font-mono text-xs">
        View needs-review items
      </a>
    </div>
  );
}
