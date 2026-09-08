// HTTP client for external retrieval sources.
// Governing rules (docs/03-engineering/reliability.md, rule 7):
//   timeout 30s, 3 retries with jittered exponential backoff on 429/5xx,
//   circuit-break per host after 5 consecutive failures, with a cooldown
//   before the breaker allows another attempt.
import { RetrievalError } from "./errors";

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface HttpOptions {
  /** Injectable for tests — must never hit the real network in test suites. */
  fetch?: FetchLike;
  timeoutMs?: number;
  retries?: number;
  breakerThreshold?: number;
  /** How long the breaker stays open before allowing a half-open probe. */
  breakerCooldownMs?: number;
  now?: () => number;
  /** Injectable sleep so backoff/cooldown never actually delays tests. */
  sleep?: (ms: number) => Promise<void>;
  /** Injectable jitter source in [0, 1) so backoff delays are deterministic in tests. */
  random?: () => number;
}

export interface HttpClient {
  get(url: string, init?: RequestInit): Promise<Response>;
}

interface BreakerState {
  consecutiveFailures: number;
  openedAt: number | null;
}

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_RETRIES = 3;
const DEFAULT_BREAKER_THRESHOLD = 5;
const DEFAULT_BREAKER_COOLDOWN_MS = 30_000;
const BASE_BACKOFF_MS = 250;

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export function createHttp(opts: HttpOptions = {}): HttpClient {
  const fetchImpl = opts.fetch ?? globalThis.fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const retries = opts.retries ?? DEFAULT_RETRIES;
  const breakerThreshold = opts.breakerThreshold ?? DEFAULT_BREAKER_THRESHOLD;
  const breakerCooldownMs = opts.breakerCooldownMs ?? DEFAULT_BREAKER_COOLDOWN_MS;
  const now = opts.now ?? Date.now;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const random = opts.random ?? Math.random;

  const breakers = new Map<string, BreakerState>();

  function getBreaker(host: string): BreakerState {
    let state = breakers.get(host);
    if (!state) {
      state = { consecutiveFailures: 0, openedAt: null };
      breakers.set(host, state);
    }
    return state;
  }

  function recordSuccess(host: string): void {
    breakers.set(host, { consecutiveFailures: 0, openedAt: null });
  }

  function recordFailure(host: string): void {
    const state = getBreaker(host);
    state.consecutiveFailures += 1;
    if (state.consecutiveFailures >= breakerThreshold) {
      state.openedAt = now();
    }
  }

  async function fetchWithTimeout(url: string, init: RequestInit | undefined): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetchImpl(url, { ...init, signal: controller.signal });
    } catch (err) {
      if (controller.signal.aborted) {
        throw new RetrievalError("timeout", `Request to ${url} timed out after ${timeoutMs}ms`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async function get(url: string, init?: RequestInit): Promise<Response> {
    const host = hostOf(url);
    const breaker = getBreaker(host);

    if (breaker.openedAt !== null) {
      const elapsed = now() - breaker.openedAt;
      if (elapsed < breakerCooldownMs) {
        throw new RetrievalError(
          "circuit_open",
          `Circuit open for ${host}: ${breaker.consecutiveFailures} consecutive failures`,
        );
      }
      // Cooldown elapsed: half-open, allow one probe attempt through.
      breaker.openedAt = null;
    }

    let attempt = 0;
    for (;;) {
      try {
        const res = await fetchWithTimeout(url, init);
        if (res.ok) {
          recordSuccess(host);
          return res;
        }
        if (res.status === 429 || res.status >= 500) {
          if (attempt < retries) {
            attempt += 1;
            const backoff = BASE_BACKOFF_MS * 2 ** (attempt - 1);
            const jitter = backoff * random();
            await sleep(backoff + jitter);
            continue;
          }
          recordFailure(host);
          throw new RetrievalError(
            res.status === 429 ? "rate_limit" : "upstream_5xx",
            `${url} responded ${res.status}`,
            res.status,
          );
        }
        // Non-retryable HTTP error (e.g. 4xx other than 429).
        recordFailure(host);
        throw new RetrievalError("unknown", `${url} responded ${res.status}`, res.status);
      } catch (err) {
        if (err instanceof RetrievalError) {
          if (err.class === "timeout") {
            recordFailure(host);
          }
          throw err;
        }
        // Unexpected network-level error (DNS, connection reset, etc.) — treat as
        // non-retryable "unknown" per rule 7 (only 429/5xx get backoff retries).
        recordFailure(host);
        throw new RetrievalError("unknown", err instanceof Error ? err.message : String(err));
      }
    }
  }

  return { get };
}
