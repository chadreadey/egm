// Token-bucket rate limiter. NCBI etiquette (docs/03-engineering/security-privacy.md):
// 3 req/s without an API key, 10 req/s with one.
export interface TokenBucketOptions {
  ratePerSec: number;
  /** Bucket capacity; defaults to ratePerSec (allows a short burst up to one second's worth). */
  burst?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export interface RateLimiter {
  acquire(): Promise<void>;
}

export function createTokenBucket(opts: TokenBucketOptions): RateLimiter {
  const capacity = opts.burst ?? Math.max(1, opts.ratePerSec);
  const ratePerSec = opts.ratePerSec;
  const now = opts.now ?? Date.now;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  let tokens = capacity;
  let last = now();

  function refill(): void {
    const t = now();
    const elapsedSec = Math.max(0, (t - last) / 1000);
    tokens = Math.min(capacity, tokens + elapsedSec * ratePerSec);
    last = t;
  }

  async function acquire(): Promise<void> {
    for (;;) {
      refill();
      if (tokens >= 1) {
        tokens -= 1;
        return;
      }
      const deficit = 1 - tokens;
      const waitMs = (deficit / ratePerSec) * 1000;
      await sleep(Math.max(1, waitMs));
    }
  }

  return { acquire };
}

/** NCBI-specific convenience: rate depends only on whether an API key is present. */
export function createNcbiRateLimiter(
  hasApiKey: boolean,
  overrides?: Pick<TokenBucketOptions, "now" | "sleep">,
): RateLimiter {
  return createTokenBucket({ ratePerSec: hasApiKey ? 10 : 3, ...overrides });
}
