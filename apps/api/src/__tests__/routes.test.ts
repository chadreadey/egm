// Route-level tests: validation, status codes, rate limiting, 404s. Uses a fake `runPipelineFn`
// injected via buildApp's test seam so these tests never touch the pipeline internals, retrieval,
// or the real Anthropic API.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import type { MapRun } from "@egm/shared";
import { buildApp } from "../server.js";
import { createStore } from "../db.js";

function fakeDoneRun(id: string, subjects: string[]): MapRun {
  return {
    id,
    created_at: "2026-09-07T00:00:00.000Z",
    input: { subjects },
    taxonomy_version: "test-v1",
    model_id: "fake-model",
    prompt_hashes: { screen: "h1", classify: "h2", synthesize: "h3", research_agenda: "h4" },
    queries: [{ source: "pubmed", query_string: "x", hit_count: 0, executed_at: "2026-09-07T00:00:00.000Z" }],
    candidates_count: 0,
    included_count: 0,
    studies: [],
    gaps: [
      { q: "q1", why: "w1", d: "d1" },
      { q: "q2", why: "w2", d: "d2" },
      { q: "q3", why: "w3", d: "d3" },
    ],
    research_agenda: [],
    status: "done",
    timings: { retrieve: 1, screen: 1, classify: 1, matrix: 1, synthesize: 1, research_agenda: 1 },
  };
}

describe("routes", () => {
  let dir: string;
  let app: FastifyInstance;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "egm-routes-test-"));
  });

  afterEach(async () => {
    await app?.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("POST /api/runs returns 202 {run_id} and the run becomes done", async () => {
    const store = createStore(join(dir, "egm.db"));
    const runPipelineFn = vi.fn(async (input, onEvent) => {
      onEvent({ step: "retrieve", status: "started" });
      onEvent({ step: "retrieve", status: "done" });
      const run = fakeDoneRun("ignored", input.subjects);
      return run;
    });
    app = buildApp({ store, runPipelineFn, hasAnthropicKey: () => true, idGen: () => "run_a" });

    const res = await app.inject({ method: "POST", url: "/api/runs", payload: { drug: "ustekinumab" } });
    expect(res.statusCode).toBe(202);
    const body = res.json() as { run_id: string };
    expect(body.run_id).toBe("run_a");

    // Give the in-process queue's fire-and-forget drain a tick to complete.
    await new Promise((resolve) => setTimeout(resolve, 10));

    const getRes = await app.inject({ method: "GET", url: "/api/runs/run_a" });
    expect(getRes.statusCode).toBe(200);
    const run = getRes.json() as MapRun;
    expect(run.status).toBe("done");
    expect(run.input.subjects).toEqual(["ustekinumab"]);
  });

  it("accepts subjects[] directly", async () => {
    const store = createStore(join(dir, "egm.db"));
    const runPipelineFn = vi.fn(async (input) => fakeDoneRun("ignored", input.subjects));
    app = buildApp({ store, runPipelineFn, hasAnthropicKey: () => true, idGen: () => "run_b" });

    const res = await app.inject({ method: "POST", url: "/api/runs", payload: { subjects: ["adalimumab"] } });
    expect(res.statusCode).toBe(202);
  });

  it("passes drug_roles through to the pipeline input", async () => {
    const store = createStore(join(dir, "egm.db"));
    const runPipelineFn = vi.fn(async (input) => fakeDoneRun("ignored", input.subjects));
    app = buildApp({ store, runPipelineFn, hasAnthropicKey: () => true, idGen: () => "run_roles" });

    const res = await app.inject({
      method: "POST",
      url: "/api/runs",
      payload: { drug: "tamoxifen", drug_roles: ["comparator", "one_arm_of_many"] },
    });
    expect(res.statusCode).toBe(202);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(runPipelineFn.mock.calls[0]![0]).toMatchObject({ subjects: ["tamoxifen"], drug_roles: ["comparator", "one_arm_of_many"] });
  });

  it("400s on a drug role the screening sheet already decides on its own", async () => {
    const store = createStore(join(dir, "egm.db"));
    app = buildApp({ store, hasAnthropicKey: () => true });

    const res = await app.inject({ method: "POST", url: "/api/runs", payload: { drug: "tamoxifen", drug_roles: ["absent"] } });
    expect(res.statusCode).toBe(400);
  });

  it("400s on context > 200 chars with a message telling the user not to enter patient information", async () => {
    const store = createStore(join(dir, "egm.db"));
    app = buildApp({ store, hasAnthropicKey: () => true });

    const longContext = "x".repeat(201);
    const res = await app.inject({ method: "POST", url: "/api/runs", payload: { drug: "ustekinumab", context: longContext } });

    expect(res.statusCode).toBe(400);
    const body = res.json() as { error: { message: string } };
    expect(body.error.message.toLowerCase()).toContain("do not enter patient information");
  });

  it("400s when neither subjects nor drug is provided", async () => {
    const store = createStore(join(dir, "egm.db"));
    app = buildApp({ store, hasAnthropicKey: () => true });

    const res = await app.inject({ method: "POST", url: "/api/runs", payload: {} });
    expect(res.statusCode).toBe(400);
  });

  it("503s with class config when ANTHROPIC_API_KEY is absent", async () => {
    const store = createStore(join(dir, "egm.db"));
    app = buildApp({ store, hasAnthropicKey: () => false });

    const res = await app.inject({ method: "POST", url: "/api/runs", payload: { drug: "ustekinumab" } });
    expect(res.statusCode).toBe(503);
    const body = res.json() as { error: { class: string } };
    expect(body.error.class).toBe("config");
  });

  it("404s on GET /api/runs/:id for an unknown id", async () => {
    const store = createStore(join(dir, "egm.db"));
    app = buildApp({ store, hasAnthropicKey: () => true });

    const res = await app.inject({ method: "GET", url: "/api/runs/does-not-exist" });
    expect(res.statusCode).toBe(404);
  });

  it("GET /health returns ok without any keys configured", async () => {
    const store = createStore(join(dir, "egm.db"));
    app = buildApp({ store, hasAnthropicKey: () => false });
    const res = await app.inject({ method: "GET", url: "/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
  });

  it("429s after a burst exceeding the per-IP rate limit", async () => {
    const store = createStore(join(dir, "egm.db"));
    const runPipelineFn = vi.fn(async (input) => fakeDoneRun("ignored", input.subjects));
    app = buildApp({ store, runPipelineFn, hasAnthropicKey: () => true, rateLimit: { max: 2, windowMs: 60_000 } });

    const responses = [];
    for (let i = 0; i < 3; i++) {
      responses.push(await app.inject({ method: "POST", url: "/api/runs", payload: { drug: "ustekinumab" } }));
    }

    expect(responses[0]?.statusCode).toBe(202);
    expect(responses[1]?.statusCode).toBe(202);
    expect(responses[2]?.statusCode).toBe(429);
  });

  it("GET /api/runs lists id/created_at/status/subjects", async () => {
    const store = createStore(join(dir, "egm.db"));
    const runPipelineFn = vi.fn(async (input) => fakeDoneRun("ignored", input.subjects));
    app = buildApp({ store, runPipelineFn, hasAnthropicKey: () => true, idGen: () => "run_list_1" });

    await app.inject({ method: "POST", url: "/api/runs", payload: { drug: "ustekinumab" } });
    await new Promise((resolve) => setTimeout(resolve, 10));

    const res = await app.inject({ method: "GET", url: "/api/runs" });
    expect(res.statusCode).toBe(200);
    const list = res.json() as Array<{ id: string; created_at: string; status: string; subjects: string[] }>;
    expect(list.some((r) => r.id === "run_list_1")).toBe(true);
  });
});
