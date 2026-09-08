import { describe, expect, it } from "vitest";
import { createTokenBucket, createNcbiRateLimiter } from "../rateLimit";

describe("createTokenBucket", () => {
  it("allows immediate acquisition up to capacity, then spaces out further acquisitions", async () => {
    let now = 0;
    const sleeps: number[] = [];
    const bucket = createTokenBucket({
      ratePerSec: 2,
      burst: 2,
      now: () => now,
      sleep: async (ms: number) => {
        sleeps.push(ms);
        now += ms; // simulate time passing while "asleep"
      },
    });

    // First two acquisitions consume the initial burst capacity with no wait.
    await bucket.acquire();
    await bucket.acquire();
    expect(sleeps).toHaveLength(0);

    // Third acquisition must wait for a token to refill at 2/sec (~500ms).
    await bucket.acquire();
    expect(sleeps.length).toBeGreaterThan(0);
    const totalWaited = sleeps.reduce((a, b) => a + b, 0);
    expect(totalWaited).toBeGreaterThanOrEqual(450);
    expect(totalWaited).toBeLessThanOrEqual(600);
  });

  it("createNcbiRateLimiter uses 3 req/s without a key and 10 req/s with one", async () => {
    let now = 0;
    const sleepsNoKey: number[] = [];
    const noKey = createNcbiRateLimiter(false, {
      now: () => now,
      sleep: async (ms) => {
        sleepsNoKey.push(ms);
        now += ms;
      },
    });
    for (let i = 0; i < 4; i += 1) await noKey.acquire();
    // 4th request beyond the 3/sec burst must wait roughly 1/3 sec.
    expect(sleepsNoKey.length).toBeGreaterThan(0);

    now = 0;
    const sleepsWithKey: number[] = [];
    const withKey = createNcbiRateLimiter(true, {
      now: () => now,
      sleep: async (ms) => {
        sleepsWithKey.push(ms);
        now += ms;
      },
    });
    for (let i = 0; i < 10; i += 1) await withKey.acquire();
    // All 10 fit within the burst capacity (10/sec) with no waiting.
    expect(sleepsWithKey).toHaveLength(0);
  });
});
