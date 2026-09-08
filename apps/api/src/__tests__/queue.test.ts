// createQueue's progress persistence: a "progress" PipelineEvent (see @egm/pipeline's
// PipelineEvent) is folded into the run's `timings` as `progress_<step>_done` /
// `progress_<step>_total` (MapRun.timings is a plain Record<string, number> — see db.ts/
// @egm/shared/types.ts, out of scope for this change), throttled to at most one DB write per
// 500ms per run, always keeping the most recent value. Uses an in-memory fake Store — never a
// real DB file or the real pipeline.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MapRun, MapRunInput } from "@egm/shared";
import type { PipelineEvent } from "@egm/pipeline";
import { createQueue, type RunPipelineFn } from "../queue.js";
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
