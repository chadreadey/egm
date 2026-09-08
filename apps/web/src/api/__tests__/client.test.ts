import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, getRun, submitRun, subscribeRunEvents } from "../client";
import { FakeEventSource } from "../../__tests__/fakeEventSource";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("client error surfacing", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("surfaces {class, message} from a 429 rate_limit body", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(429, { error: { class: "rate_limit", message: "too many run requests from this IP" } })),
    );

    await expect(submitRun({ subjects: ["x"] })).rejects.toMatchObject({
      class: "rate_limit",
      message: "too many run requests from this IP",
    });
  });

  it("surfaces a 404 body's message with no class", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(404, { error: { message: "run r1 not found" } })));

    try {
      await getRun("r1");
      throw new Error("expected getRun to reject");
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      const apiErr = err as ApiError;
      expect(apiErr.message).toBe("run r1 not found");
      expect(apiErr.class).toBeUndefined();
    }
  });

  it("never invents a message when the body isn't JSON", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("not json", { status: 500 })),
    );

    await expect(submitRun({ subjects: ["x"] })).rejects.toMatchObject({
      message: "request failed with status 500",
    });
  });
});

describe("subscribeRunEvents", () => {
  beforeEach(() => {
    FakeEventSource.reset();
    vi.stubGlobal("EventSource", FakeEventSource as unknown as typeof EventSource);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("delivers parsed step events to the listener", () => {
    const events: unknown[] = [];
    const unsubscribe = subscribeRunEvents("r1", (e) => events.push(e));

    const es = FakeEventSource.latest();
    expect(es.url).toBe("/api/runs/r1/events");
    es.emit("step", { step: "retrieve", status: "started" });
    es.emit("step", { step: "retrieve", status: "done", counts: { candidates: 3 }, ms: 12 });

    expect(events).toEqual([
      { step: "retrieve", status: "started" },
      { step: "retrieve", status: "done", counts: { candidates: 3 }, ms: 12 },
    ]);

    unsubscribe();
    expect(es.closed).toBe(true);
  });

  it("reconnects after an unexpected drop, and stops once unsubscribed", () => {
    vi.useFakeTimers();
    try {
      const onClose = vi.fn();
      const unsubscribe = subscribeRunEvents("r1", () => {}, onClose);

      const first = FakeEventSource.latest();
      first.onerror?.();
      expect(first.closed).toBe(true);
      expect(onClose).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(1000);
      expect(FakeEventSource.instances.length).toBe(2);

      unsubscribe();
      const second = FakeEventSource.latest();
      expect(second.closed).toBe(true);

      // An error after unsubscribe must not schedule another reconnect.
      second.onerror?.();
      vi.advanceTimersByTime(5000);
      expect(FakeEventSource.instances.length).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
