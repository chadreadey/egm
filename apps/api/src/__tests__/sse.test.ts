// SSE (GET /api/runs/:id/events) emits started/done step events in order for a fake run.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { MapRun } from "@egm/shared";
import type { PipelineEvent } from "@egm/pipeline";
import { buildApp } from "../server.js";
import { createStore } from "../db.js";

function fakeRun(id: string, subjects: string[]): MapRun {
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

describe("SSE /api/runs/:id/events", () => {
  let dir: string;
  let app: FastifyInstance;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "egm-sse-test-"));
  });

  afterEach(async () => {
    await app?.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("streams started/done events in order and closes on the final step", async () => {
    const store = createStore(join(dir, "egm.db"));

    let released!: () => void;
    const gate = new Promise<void>((resolve) => {
      released = resolve;
    });

    const runPipelineFn = async (input: { subjects: string[] }, onEvent: (e: PipelineEvent) => void) => {
      onEvent({ step: "retrieve", status: "started" });
      onEvent({ step: "retrieve", status: "done" });
      onEvent({ step: "screen", status: "started" });
      onEvent({ step: "screen", status: "done" });
      onEvent({ step: "classify", status: "started" });
      onEvent({ step: "classify", status: "done" });
      onEvent({ step: "matrix", status: "started" });
      onEvent({ step: "matrix", status: "done" });
      onEvent({ step: "synthesize", status: "started" });
      onEvent({ step: "synthesize", status: "done" });
      onEvent({ step: "research_agenda", status: "started" });
      // Delay the final event so the test can subscribe before the run finishes.
      await gate;
      onEvent({ step: "research_agenda", status: "done" });
      return fakeRun("run_sse_1", input.subjects);
    };

    app = buildApp({ store, runPipelineFn, hasAnthropicKey: () => true, idGen: () => "run_sse_1" });
    await app.ready();

    const postRes = await app.inject({ method: "POST", url: "/api/runs", payload: { drug: "ustekinumab" } });
    expect(postRes.statusCode).toBe(202);

    // Give the queue a tick to start draining and emit the first events before we connect.
    await new Promise((resolve) => setTimeout(resolve, 5));

    const address = await app.listen({ port: 0, host: "127.0.0.1" });
    try {
      const controller = new AbortController();
      const res = await fetch(`${address}/api/runs/run_sse_1/events`, { signal: controller.signal });
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/event-stream");

      const reader = res.body?.getReader();
      if (!reader) throw new Error("no body reader");
      const decoder = new TextDecoder();
      let buffer = "";
      const steps: string[] = [];

      released();

      const deadline = Date.now() + 5000;
      while (!steps.includes("research_agenda:done") && Date.now() < deadline) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split("\n\n");
        buffer = parts.pop() ?? "";
        for (const part of parts) {
          const dataLine = part.split("\n").find((l) => l.startsWith("data: "));
          if (!dataLine) continue;
          const event = JSON.parse(dataLine.slice("data: ".length)) as { step: string; status: string };
          steps.push(`${event.step}:${event.status}`);
        }
      }
      controller.abort();

      expect(steps[0]).toBe("retrieve:started");
      expect(steps).toContain("retrieve:done");
      expect(steps[steps.length - 1]).toBe("research_agenda:done");
      // started always precedes done for the same step.
      const retrieveStartedIdx = steps.indexOf("retrieve:started");
      const retrieveDoneIdx = steps.indexOf("retrieve:done");
      expect(retrieveStartedIdx).toBeLessThan(retrieveDoneIdx);
    } finally {
      await app.close();
    }
  }, 10_000);
});
