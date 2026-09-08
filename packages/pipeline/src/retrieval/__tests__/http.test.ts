import { describe, expect, it, vi } from "vitest";
import { createHttp } from "../http";
import { RetrievalError } from "../errors";
import { textResponse } from "./testUtils";

function makeDeterministicOpts() {
  return {
    sleep: async () => {}, // no real delay in tests
    random: () => 0, // no jitter randomness
  };
}

describe("createHttp", () => {
  it("retries on 503 then succeeds", async () => {
    let calls = 0;
    const fetchMock = vi.fn(async () => {
      calls += 1;
      if (calls < 2) return textResponse(503, "unavailable");
      return textResponse(200, "ok");
    });
    const http = createHttp({ fetch: fetchMock, ...makeDeterministicOpts() });
    const res = await http.get("https://example.test/a");
    expect(await res.text()).toBe("ok");
    expect(calls).toBe(2);
  });

  it("gives up after exhausting retries on repeated 5xx and classifies upstream_5xx", async () => {
    const fetchMock = vi.fn(async () => textResponse(502, "bad gateway"));
    const http = createHttp({ fetch: fetchMock, retries: 3, ...makeDeterministicOpts() });
    await expect(http.get("https://example.test/b")).rejects.toMatchObject({
      class: "upstream_5xx",
    });
    // 1 initial attempt + 3 retries = 4 calls
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("classifies 429 as rate_limit after retries exhausted", async () => {
    const fetchMock = vi.fn(async () => textResponse(429, "slow down"));
    const http = createHttp({ fetch: fetchMock, retries: 1, ...makeDeterministicOpts() });
    await expect(http.get("https://example.test/c")).rejects.toMatchObject({
      class: "rate_limit",
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("maps an abort/timeout to the timeout error class and does not retry", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("aborted", "AbortError"));
        });
      });
    });
    const http = createHttp({ fetch: fetchMock, timeoutMs: 5, retries: 3, ...makeDeterministicOpts() });
    await expect(http.get("https://example.test/d")).rejects.toMatchObject({ class: "timeout" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("opens the circuit after breakerThreshold consecutive failures and fails fast", async () => {
    const fetchMock = vi.fn(async () => textResponse(500, "err"));
    const http = createHttp({
      fetch: fetchMock,
      retries: 0,
      breakerThreshold: 5,
      ...makeDeterministicOpts(),
    });

    for (let i = 0; i < 5; i += 1) {
      await expect(http.get("https://example.test/breaker")).rejects.toMatchObject({
        class: "upstream_5xx",
      });
    }
    expect(fetchMock).toHaveBeenCalledTimes(5);

    // 6th call should fail fast as circuit_open without hitting fetch again.
    await expect(http.get("https://example.test/breaker")).rejects.toMatchObject({
      class: "circuit_open",
    });
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it("half-opens after the cooldown elapses and allows a new attempt", async () => {
    let now = 0;
    const fetchMock = vi.fn(async () => textResponse(500, "err"));
    const http = createHttp({
      fetch: fetchMock,
      retries: 0,
      breakerThreshold: 2,
      breakerCooldownMs: 1000,
      now: () => now,
      ...makeDeterministicOpts(),
    });

    await expect(http.get("https://example.test/cooldown")).rejects.toMatchObject({ class: "upstream_5xx" });
    await expect(http.get("https://example.test/cooldown")).rejects.toMatchObject({ class: "upstream_5xx" });
    // breaker now open
    await expect(http.get("https://example.test/cooldown")).rejects.toMatchObject({ class: "circuit_open" });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    now += 1001; // advance past cooldown
    await expect(http.get("https://example.test/cooldown")).rejects.toMatchObject({ class: "upstream_5xx" });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("every thrown error carries a class and optional status", async () => {
    const fetchMock = vi.fn(async () => textResponse(503, "x"));
    const http = createHttp({ fetch: fetchMock, retries: 0, ...makeDeterministicOpts() });
    try {
      await http.get("https://example.test/e");
      expect.unreachable("should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(RetrievalError);
      const re = err as RetrievalError;
      expect(re.class).toBe("upstream_5xx");
      expect(re.status).toBe(503);
      expect(typeof re.message).toBe("string");
    }
  });
});
