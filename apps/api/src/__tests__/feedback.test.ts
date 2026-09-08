// Feedback round-trips: POST /api/runs/:id/feedback stores it, and it's retrievable via the
// store (the FM-1 "report a missed study" detection affordance).
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { MapRun } from "@egm/shared";
import { buildApp } from "../server.js";
import { createStore, type Store } from "../db.js";

function fakeDoneRun(id: string, subjects: string[]): MapRun {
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

describe("POST /api/runs/:id/feedback", () => {
  let dir: string;
  let app: FastifyInstance;
  let store: Store;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "egm-feedback-test-"));
    store = createStore(join(dir, "egm.db"));
    store.insertRun("run_fb_1", { subjects: ["ustekinumab"] }, "2026-09-07T00:00:00.000Z");
    store.updateRun(fakeDoneRun("run_fb_1", ["ustekinumab"]));
    app = buildApp({ store, hasAnthropicKey: () => true });
  });

  afterEach(async () => {
    await app?.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("returns 201 and the feedback is retrievable from the store", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run_fb_1/feedback",
      payload: { cell: "OUT1:DESIGN_A", type: "missed_study", note: "PMID 12345678 covers this cell" },
    });

    expect(res.statusCode).toBe(201);
    const body = res.json() as { id: number; run_id: string; cell?: string; type: string; note: string };
    expect(body.run_id).toBe("run_fb_1");
    expect(body.type).toBe("missed_study");
    expect(body.cell).toBe("OUT1:DESIGN_A");

    const rows = store.listFeedback("run_fb_1");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.note).toBe("PMID 12345678 covers this cell");
  });

  it("accepts feedback without cell/study_ref (type other)", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run_fb_1/feedback",
      payload: { type: "other", note: "general note" },
    });
    expect(res.statusCode).toBe(201);
  });

  it("404s for feedback on an unknown run", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/runs/does-not-exist/feedback",
      payload: { type: "other", note: "x" },
    });
    expect(res.statusCode).toBe(404);
  });

  it("400s on an invalid feedback type", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run_fb_1/feedback",
      payload: { type: "not_a_real_type", note: "x" },
    });
    expect(res.statusCode).toBe(400);
  });
});
