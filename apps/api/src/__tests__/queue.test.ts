// createQueue's progress persistence: a "progress" PipelineEvent (see @egm/pipeline's
// PipelineEvent) is folded into the run's `timings` as `progress_<step>_done` /
// `progress_<step>_total` (MapRun.timings is a plain Record<string, number> — see db.ts/
// @egm/shared/types.ts, out of scope for this change), throttled to at most one DB write per
// 500ms per run, always keeping the most recent value. Uses an in-memory fake Store — never a
// real DB file or the real pipeline.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MapRun, MapRunInput, Study } from "@egm/shared";
import type { PipelineEvent } from "@egm/pipeline";
import { createQueue, type RunLogger, type RunPipelineFn } from "../queue.js";
import type { FeedbackRow, RunListItem, Store } from "../db.js";

function makeFakeStore(): Store {
  const runs = new Map<string, MapRun>();
  return {
    insertRun(id, input, createdAt) {
      runs.set(id, {
        id,
        created_at: createdAt,
        input,
        taxonomy_version: "",
        model_id: "",
        prompt_hashes: {},
        queries: [],
        candidates_count: 0,
        included_count: 0,
        studies: [],
        gaps: [],
        research_agenda: [],
        status: "queued",
        timings: {},
      });
    },
    updateRun(run) {
      runs.set(run.id, run);
    },
    getRun(id) {
      return runs.get(id);
    },
    listRuns(): RunListItem[] {
      return [...runs.values()].map((r) => ({ id: r.id, created_at: r.created_at, status: r.status, subjects: r.input.subjects }));
    },
    insertFeedback(): FeedbackRow {
      throw new Error("insertFeedback: not used by queue.test.ts");
    },
    listFeedback(): FeedbackRow[] {
      return [];
    },
    close() {},
  };
}

function doneRun(id: string, subjects: string[]): MapRun {
  return {
    id,
    created_at: "2026-09-07T00:00:00.000Z",
    input: { subjects },
    taxonomy_version: "test-v1",
    model_id: "fake-model",
    prompt_hashes: {},
    queries: [],
    candidates_count: 0,
    included_count: 0,
    studies: [],
    gaps: [],
    research_agenda: [],
    status: "done",
    timings: {},
  };
}

describe("createQueue — progress persistence", () => {
  it("persists progress_<step>_done/total onto the run's timings", async () => {
    vi.useFakeTimers();
    try {
      const store = makeFakeStore();
      store.insertRun("run_1", { subjects: ["x"] }, "2026-09-07T00:00:00.000Z");

      let releaseGate!: () => void;
      const gate = new Promise<void>((resolve) => {
        releaseGate = resolve;
      });
      const runPipelineFn: RunPipelineFn = async (input: MapRunInput, onEvent) => {
        onEvent({ step: "retrieve", status: "started" });
        onEvent({ step: "retrieve", status: "progress", counts: { done: 2, total: 4 } });
        await gate;
        return doneRun("run_1", input.subjects);
      };

      const queue = createQueue(store, runPipelineFn);
      queue.enqueue("run_1", { subjects: ["x"] }, "openai");

      // The throttle is per RUN (not per step) — the very first progress tick for this run
      // writes immediately (see PROGRESS_THROTTLE_MS).
      const mid = store.getRun("run_1")!;
      expect(mid.timings.progress_retrieve_done).toBe(2);
      expect(mid.timings.progress_retrieve_total).toBe(4);

      releaseGate();
      await vi.runOnlyPendingTimersAsync();
      // Once runPipeline resolves, the queue's final store.updateRun(run) writes the pipeline's
      // own returned MapRun (with its own real `timings`, no progress_* fields) — expected: the
      // progress_* fields were only ever a stand-in for a stale "running" state.
      expect(store.getRun("run_1")!.status).toBe("done");
    } finally {
      vi.useRealTimers();
    }
  });

  it("a later progress event for a different step, reported within the same run's throttle window, still lands (merged, not lost)", async () => {
    vi.useFakeTimers();
    try {
      const store = makeFakeStore();
      store.insertRun("run_1b", { subjects: ["x"] }, "2026-09-07T00:00:00.000Z");

      let releaseGate!: () => void;
      const gate = new Promise<void>((resolve) => {
        releaseGate = resolve;
      });
      const runPipelineFn: RunPipelineFn = async (input: MapRunInput, onEvent) => {
        onEvent({ step: "retrieve", status: "progress", counts: { done: 2, total: 4 } }); // t=0: immediate
        onEvent({ step: "screen", status: "progress", counts: { done: 4, total: 20 } }); // t=0: throttled, queued
        await gate;
        return doneRun("run_1b", input.subjects);
      };

      const queue = createQueue(store, runPipelineFn);
      queue.enqueue("run_1b", { subjects: ["x"] }, "openai");

      // Only the first (retrieve) tick has landed so far — screen's is still pending.
      expect(store.getRun("run_1b")!.timings.progress_retrieve_done).toBe(2);
      expect(store.getRun("run_1b")!.timings.progress_screen_done).toBeUndefined();

      vi.advanceTimersByTime(500); // the trailing flush fires, writing screen's pending value
      const run = store.getRun("run_1b")!;
      expect(run.timings.progress_screen_done).toBe(4);
      expect(run.timings.progress_screen_total).toBe(20);
      // The earlier retrieve write is still there — writeProgress merges into existing timings.
      expect(run.timings.progress_retrieve_done).toBe(2);

      releaseGate();
      await vi.runOnlyPendingTimersAsync();
    } finally {
      vi.useRealTimers();
    }
  });

  it("throttles rapid progress writes to at most one per 500ms, always keeping the latest value", async () => {
    vi.useFakeTimers();
    try {
      const store = makeFakeStore();
      store.insertRun("run_2", { subjects: ["x"] }, "2026-09-07T00:00:00.000Z");

      let releaseGate!: () => void;
      const gate = new Promise<void>((resolve) => {
        releaseGate = resolve;
      });
      let emit!: (e: PipelineEvent) => void;
      const runPipelineFn: RunPipelineFn = async (input: MapRunInput, onEvent) => {
        emit = onEvent;
        onEvent({ step: "screen", status: "progress", counts: { done: 1, total: 10 } }); // t=0: writes immediately
        await gate;
        return doneRun("run_2", input.subjects);
      };

      const queue = createQueue(store, runPipelineFn);
      queue.enqueue("run_2", { subjects: ["x"] }, "openai");

      expect(store.getRun("run_2")!.timings.progress_screen_done).toBe(1);

      vi.advanceTimersByTime(100); // t=100
      emit({ step: "screen", status: "progress", counts: { done: 2, total: 10 } }); // within window: queued
      expect(store.getRun("run_2")!.timings.progress_screen_done).toBe(1); // not yet written

      vi.advanceTimersByTime(100); // t=200
      emit({ step: "screen", status: "progress", counts: { done: 3, total: 10 } }); // overwrites the pending value
      expect(store.getRun("run_2")!.timings.progress_screen_done).toBe(1); // still not written

      vi.advanceTimersByTime(300); // t=500: the trailing flush should fire now
      expect(store.getRun("run_2")!.timings.progress_screen_done).toBe(3); // latest pending value, not 2
      expect(store.getRun("run_2")!.timings.progress_screen_total).toBe(10);

      releaseGate();
      await vi.runOnlyPendingTimersAsync();
      expect(store.getRun("run_2")!.status).toBe("done");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("crash path", () => {
  it("emits a terminal failed event when runPipeline throws, so SSE clients do not wait forever", async () => {
    const runs = new Map<string, MapRun>();
    const store = {
      insertRun: (id: string, input: MapRunInput, createdAt: string) => {
        runs.set(id, { id, created_at: createdAt, input, taxonomy_version: "", model_id: "", prompt_hashes: {}, queries: [],
          candidates_count: 0, included_count: 0, studies: [], gaps: [], research_agenda: [], status: "queued", timings: {} });
      },
      updateRun: (run: MapRun) => { runs.set(run.id, run); },
      getRun: (id: string) => runs.get(id),
      listRuns: () => [],
    };
    const boom: RunPipelineFn = async () => { throw new Error("ENOENT: prompts/screen.v1.md"); };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const queue = createQueue(store as any, boom);
    const seen: PipelineEvent[] = [];
    store.insertRun("r1", { subjects: ["x"] }, new Date().toISOString());
    queue.subscribe("r1", (e) => seen.push(e));
    queue.enqueue("r1", { subjects: ["x"] }, "claude");
    await new Promise((r) => setTimeout(r, 20));
    expect(seen.some((e) => e.step === "pipeline" && e.status === "failed" && /ENOENT/.test(e.message ?? ""))).toBe(true);
    expect(runs.get("r1")?.status).toBe("failed");
  });
});

// --- Pipeline lifecycle logging --------------------------------------------------------------
// The deployed API logged every HTTP request in detail and nothing about pipeline execution: a
// run that degraded to "partial" (three screening batches quarantined, 36 of 57 records lost)
// left no trace in the server logs at all. createQueue now emits structured lines through the
// injected logger — `app.log` in production (see server.ts), a capturing fake here, so these
// tests assert on the logged OBJECTS rather than scraping stdout, and never touch a real
// logger, the network, or the real pipeline.

interface LogCall {
  level: "info" | "warn" | "error";
  obj: Record<string, unknown>;
  msg: string | undefined;
}

function makeCapturingLogger(): { calls: LogCall[]; logger: RunLogger; withEvent(event: string): LogCall[] } {
  const calls: LogCall[] = [];
  const record = (level: LogCall["level"]) => (obj: Record<string, unknown>, msg?: string) => {
    calls.push({ level, obj, msg });
  };
  return {
    calls,
    logger: { info: record("info"), warn: record("warn"), error: record("error") },
    withEvent(event) {
      return calls.filter((c) => c.obj.event === event);
    },
  };
}

/** A study in the needs_review tray — what a quarantined batch leaves behind (ADR-003). */
function parkedStudy(id: string): Study {
  return {
    id,
    title: "a title",
    source: "pubmed",
    source_tier: "indexed",
    needs_review: true,
    review_reason: "quarantined batch",
    screen: { include: true, reason: "S-01 matched" },
  };
}

describe("pipeline lifecycle logging", () => {
  it("logs one line per quarantined batch naming the stage, error class and record count", async () => {
    const store = makeFakeStore();
    store.insertRun("run_q", { subjects: ["adalimumab"] }, "2026-09-07T00:00:00.000Z");

    const recordIds = ["30000001", "30000002", "30000003"];
    const runPipelineFn: RunPipelineFn = async (input, onEvent) => {
      onEvent({ step: "screen", status: "started" });
      onEvent({ step: "screen", status: "done", counts: { included: 21, parked: 0, quarantined: 2 } });
      return {
        ...doneRun("run_q", input.subjects),
        status: "partial",
        studies: recordIds.map(parkedStudy),
        quarantined_batches: [
          {
            stage: "screen",
            class: "parse_error",
            message: "Response was not valid JSON (parse_error): Unexpected token",
            prompt_hash: "abc123",
            record_ids: recordIds,
          },
          {
            stage: "classify",
            class: "rate_limit",
            message: "Rate limited by the provider after 5 attempts (rate_limit)",
            prompt_hash: "def456",
            record_ids: ["NCT05000001"],
          },
        ],
      };
    };

    const { logger, withEvent } = makeCapturingLogger();
    const queue = createQueue(store, runPipelineFn, logger);
    queue.enqueue("run_q", { subjects: ["adalimumab"] }, "kimi-groq");
    await new Promise((r) => setTimeout(r, 20));

    const quarantines = withEvent("pipeline_batch_quarantined");
    expect(quarantines).toHaveLength(2);
    expect(quarantines[0]!.level).toBe("warn");
    expect(quarantines[0]!.obj).toMatchObject({
      run_id: "run_q",
      stage: "screen",
      error_class: "parse_error",
      record_count: 3,
      prompt_hash: "abc123",
    });
    // Small batches log their ids too, so "which records did we lose" is answerable from logs.
    expect(quarantines[0]!.obj.record_ids).toEqual(recordIds);
    expect(quarantines[0]!.obj.message).toContain("parse_error");
    expect(quarantines[1]!.obj).toMatchObject({ stage: "classify", error_class: "rate_limit", record_count: 1 });
  });

  it("logs a completed run's final status and counts", async () => {
    const store = makeFakeStore();
    store.insertRun("run_done", { subjects: ["ustekinumab"] }, "2026-09-07T00:00:00.000Z");

    const runPipelineFn: RunPipelineFn = async (input) => ({
      ...doneRun("run_done", input.subjects),
      candidates_count: 57,
      included_count: 21,
      studies: [parkedStudy("30000009")],
      gaps: [{ q: "q1", why: "why1", d: "d1" }],
    });

    const { logger, withEvent } = makeCapturingLogger();
    const queue = createQueue(store, runPipelineFn, logger);
    queue.enqueue("run_done", { subjects: ["ustekinumab"] }, "kimi-groq");
    await new Promise((r) => setTimeout(r, 20));

    const started = withEvent("run_started");
    expect(started).toHaveLength(1);
    expect(started[0]!.obj).toMatchObject({ run_id: "run_done", profile_id: "kimi-groq", subjects: ["ustekinumab"] });

    const finished = withEvent("run_finished");
    expect(finished).toHaveLength(1);
    expect(finished[0]!.level).toBe("info");
    expect(finished[0]!.obj).toMatchObject({
      run_id: "run_done",
      status: "done",
      model_id: "fake-model",
      candidates: 57,
      included: 21,
      parked_for_review: 1,
      quarantined_batches: 0,
      gaps: 1,
    });
    expect(typeof finished[0]!.obj.ms).toBe("number");
  });

  it("logs a partial run at warn level with its quarantined-batch count", async () => {
    const store = makeFakeStore();
    store.insertRun("run_partial", { subjects: ["x"] }, "2026-09-07T00:00:00.000Z");

    const runPipelineFn: RunPipelineFn = async (input) => ({
      ...doneRun("run_partial", input.subjects),
      status: "partial",
      candidates_count: 57,
      included_count: 21,
      quarantined_batches: [
        { stage: "screen", class: "parse_error", message: "m", prompt_hash: "h", record_ids: ["1", "2"] },
      ],
    });

    const { logger, withEvent } = makeCapturingLogger();
    const queue = createQueue(store, runPipelineFn, logger);
    queue.enqueue("run_partial", { subjects: ["x"] }, "claude");
    await new Promise((r) => setTimeout(r, 20));

    const finished = withEvent("run_finished");
    expect(finished).toHaveLength(1);
    expect(finished[0]!.level).toBe("warn");
    expect(finished[0]!.obj).toMatchObject({ status: "partial", quarantined_batches: 1 });
  });

  it("logs a pipeline-reported failure with its error class, message and stage, and never the run's context text", async () => {
    const store = makeFakeStore();
    const secret = "patient note the user typed";
    store.insertRun("run_fail", { subjects: ["x"], context: secret }, "2026-09-07T00:00:00.000Z");

    const runPipelineFn: RunPipelineFn = async (input, onEvent) => {
      onEvent({ step: "retrieve", status: "failed" });
      return {
        ...doneRun("run_fail", input.subjects),
        status: "failed",
        error: { class: "circuit_open", message: "PubMed circuit open after 5 consecutive failures" },
      };
    };

    const { logger, calls, withEvent } = makeCapturingLogger();
    const queue = createQueue(store, runPipelineFn, logger);
    queue.enqueue("run_fail", { subjects: ["x"], context: secret }, "claude");
    await new Promise((r) => setTimeout(r, 20));

    const failed = withEvent("run_failed");
    expect(failed).toHaveLength(1);
    expect(failed[0]!.level).toBe("error");
    expect(failed[0]!.obj).toMatchObject({
      run_id: "run_fail",
      error_class: "circuit_open",
      stage: "retrieve",
      message: "PubMed circuit open after 5 consecutive failures",
    });
    // The run's `context` is free text typed by a user (security-privacy.md) — it is never
    // logged verbatim, only its length.
    expect(JSON.stringify(calls)).not.toContain(secret);
    expect(withEvent("run_started")[0]!.obj).toMatchObject({ context_chars: secret.length });
  });

  it("logs no line per progress tick, and at most one line per stage per run", async () => {
    const store = makeFakeStore();
    store.insertRun("run_vol", { subjects: ["x"] }, "2026-09-07T00:00:00.000Z");

    const runPipelineFn: RunPipelineFn = async (input, onEvent) => {
      onEvent({ step: "screen", status: "started" });
      for (let i = 1; i <= 50; i++) onEvent({ step: "screen", status: "progress", counts: { done: i, total: 50 } });
      onEvent({ step: "screen", status: "done", counts: { included: 50 }, ms: 1234 });
      // A second done event for the same stage must not double the line.
      onEvent({ step: "screen", status: "done", counts: { included: 50 }, ms: 1234 });
      return doneRun("run_vol", input.subjects);
    };

    const { logger, calls, withEvent } = makeCapturingLogger();
    const queue = createQueue(store, runPipelineFn, logger);
    queue.enqueue("run_vol", { subjects: ["x"] }, "claude");
    await new Promise((r) => setTimeout(r, 20));

    const stages = withEvent("pipeline_stage");
    expect(stages).toHaveLength(1);
    expect(stages[0]!.obj).toMatchObject({ stage: "screen", outcome: "done", ms: 1234 });
    // run_started + one stage line + run_finished. 50 progress ticks contributed nothing.
    expect(calls).toHaveLength(3);
  });

  describe("concurrency", () => {
    /** A pipeline fn that reports when each run starts and blocks until released, so a test can
     * observe how many runs are in flight at once rather than inferring it from timing. */
    function gatedPipeline() {
      const started: string[] = [];
      const release: Array<() => void> = [];
      let peak = 0;
      let inFlight = 0;
      const fn: RunPipelineFn = async (input) => {
        started.push(input.subjects[0] as string);
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await new Promise<void>((resolve) => release.push(resolve));
        inFlight -= 1;
        return doneRun("x", input.subjects);
      };
      return { fn, started, releaseAll: () => { for (const r of release.splice(0)) r(); }, peak: () => peak };
    }

    const job = (n: number) => ({ id: `run_${n}`, input: { subjects: [`drug_${n}`] } as MapRunInput });

    /** Lets every already-resolved promise settle. The queue starts jobs synchronously from
     * `enqueue` but each one awaits, so the observable state only settles a few microtasks in. */
    const flush = async (): Promise<void> => {
      for (let i = 0; i < 10; i++) await Promise.resolve();
    };

    it("runs several jobs at once instead of one at a time", async () => {
      const store = makeFakeStore();
      const gate = gatedPipeline();
      const queue = createQueue(store, gate.fn, undefined, { concurrency: 4 });

      for (let n = 0; n < 4; n++) queue.enqueue(job(n).id, job(n).input, "claude");
      await flush();

      // All four are inside the pipeline before any of them has returned — under the old
      // concurrency-1 queue only the first would have started.
      expect(gate.started).toEqual(["drug_0", "drug_1", "drug_2", "drug_3"]);
      gate.releaseAll();
      await flush();
    });

    it("never exceeds the configured concurrency, and refills a lane as soon as one frees", async () => {
      const store = makeFakeStore();
      const gate = gatedPipeline();
      const queue = createQueue(store, gate.fn, undefined, { concurrency: 2 });

      for (let n = 0; n < 5; n++) queue.enqueue(job(n).id, job(n).input, "claude");
      await flush();
      expect(gate.started).toEqual(["drug_0", "drug_1"]); // FIFO: submission order still decides

      gate.releaseAll();
      await flush();
      expect(gate.started).toEqual(["drug_0", "drug_1", "drug_2", "drug_3"]);

      gate.releaseAll();
      await flush();
      expect(gate.started).toHaveLength(5);
      expect(gate.peak()).toBeLessThanOrEqual(2);

      gate.releaseAll();
      await flush();
    });

    it("clamps a nonsensical concurrency to one lane rather than draining nothing", async () => {
      const store = makeFakeStore();
      const gate = gatedPipeline();
      const queue = createQueue(store, gate.fn, undefined, { concurrency: 0 });

      queue.enqueue("run_a", { subjects: ["drug_a"] } as MapRunInput, "claude");
      await flush();
      expect(gate.started).toEqual(["drug_a"]);
      gate.releaseAll();
      await flush();
    });
  });

  it("stays silent (and working) when no logger is injected", async () => {
    const store = makeFakeStore();
    store.insertRun("run_noop", { subjects: ["x"] }, "2026-09-07T00:00:00.000Z");
    const queue = createQueue(store, async (input) => doneRun("run_noop", input.subjects));
    queue.enqueue("run_noop", { subjects: ["x"] }, "claude");
    await new Promise((r) => setTimeout(r, 20));
    expect(store.getRun("run_noop")!.status).toBe("done");
  });
});
