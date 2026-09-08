// In-flight status persistence + orphan sweep on boot (found on the first live run).
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MapRun } from "@egm/shared";
import type { PipelineEvent } from "@egm/pipeline";
import { buildApp } from "../server.js";
import { createStore } from "../db.js";

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), "egm-status-")); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

function baseRun(id: string, status: MapRun["status"]): MapRun {
  return {
    id, created_at: new Date().toISOString(), input: { subjects: ["ustekinumab"] },
    taxonomy_version: "v1", model_id: "test", prompt_hashes: {}, queries: [],
    candidates_count: 0, included_count: 0, studies: [], gaps: [], research_agenda: [],
    status, timings: {},
  };
}

describe("run status while in flight", () => {
  it("persists the current stage so GET /api/runs/:id is not stuck at queued", async () => {
    const store = createStore(join(dir, "egm.db"));
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const runPipelineFn = async (input: { subjects: string[] }, onEvent: (e: PipelineEvent) => void) => {
      onEvent({ step: "retrieve", status: "started" });
      onEvent({ step: "retrieve", status: "done" });
      onEvent({ step: "screen", status: "started" });
      await gate; // hold the run open mid-screening
      return { ...baseRun("x", "done"), input };
    };
    const app = await buildApp({ store, runPipelineFn, hasAnthropicKey: () => true });
    const res = await app.inject({ method: "POST", url: "/api/runs", payload: { drug: "ustekinumab" } });
    const { run_id } = res.json() as { run_id: string };
    await new Promise((r) => setTimeout(r, 20));
    const mid = await app.inject({ method: "GET", url: `/api/runs/${run_id}` });
    expect((mid.json() as MapRun).status).toBe("screening");
    release();
    await new Promise((r) => setTimeout(r, 20));
    await app.close();
  });

  it("marks runs that were in flight at the last shutdown as failed, naming the reason", async () => {
    const store = createStore(join(dir, "egm.db"));
    for (const [id, status] of [["orphan-1", "screening"], ["orphan-2", "queued"], ["finished", "done"]] as const) {
      const run = baseRun(id, status);
      store.insertRun(id, run.input, run.created_at);
      store.updateRun(run);
    }
    const app = await buildApp({ store, runPipelineFn: async () => baseRun("n", "done"), hasAnthropicKey: () => true });
    for (const id of ["orphan-1", "orphan-2"]) {
      const r = (await app.inject({ method: "GET", url: `/api/runs/${id}` })).json() as MapRun;
      expect(r.status).toBe("failed");
      expect(r.error?.message).toMatch(/restarted while this run was in progress/);
      expect(r.error?.message).not.toMatch(/timeout/i);
    }
    const ok = (await app.inject({ method: "GET", url: "/api/runs/finished" })).json() as MapRun;
    expect(ok.status).toBe("done");
    await app.close();
  });
});
