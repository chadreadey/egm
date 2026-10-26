// Public demo vs developer workbench: what a visitor without workbench access can and cannot
// reach (security-privacy.md). Uses a fake `runPipelineFn` and a temp SQLite store; never
// touches the network or a real pipeline.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import type { MapRun } from "@egm/shared";
import { buildApp, type BuildAppOptions } from "../server.js";
import { createStore, type Store } from "../db.js";

const FEATURED = "featured-run";
const PRIVATE = "private-run";

function fakeDoneRun(id: string, subjects: string[]): MapRun {
  return {
    id,
    created_at: "2026-09-07T00:00:00.000Z",
    input: { subjects },
    taxonomy_version: "test-v1",
    model_id: "fake-model",
    prompt_hashes: { screen: "h1", classify: "h2", synthesize: "h3", research_agenda: "h4" },
    queries: [],
    candidates_count: 0,
    included_count: 0,
    studies: [],
    gaps: [],
    research_agenda: [],
    status: "done",
    timings: { retrieve: 1, screen: 1, classify: 1, matrix: 1, synthesize: 1, research_agenda: 1 },
  };
}

function seedDone(store: Store, id: string, subject: string): void {
  store.insertRun(id, { subjects: [subject] }, "2026-09-07T00:00:00.000Z");
  store.updateRun(fakeDoneRun(id, [subject]));
}

/** The `Cookie` header value for the visitor's own-runs cookie a response set. */
function ownedRunsCookie(res: { cookies: Array<{ name: string; value: string }> }): string {
  const c = res.cookies.find((x) => x.name === "egm_runs");
  if (!c) throw new Error("response did not set egm_runs");
  return `egm_runs=${encodeURIComponent(c.value)}`;
}

describe("public demo vs developer workbench", () => {
  let dir: string;
  let store: Store;
  let app: FastifyInstance | undefined;
  let nextId: number;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "egm-public-test-"));
    store = createStore(join(dir, "egm.db"));
    seedDone(store, FEATURED, "tamoxifen");
    seedDone(store, PRIVATE, "verapamil");
    nextId = 0;
  });

  afterEach(async () => {
    await app?.close();
    await rm(dir, { recursive: true, force: true });
  });

  function build(overrides: Partial<BuildAppOptions> = {}, withPassword = true): FastifyInstance {
    return buildApp({
      store,
      runPipelineFn: async (input) => fakeDoneRun("ignored", input.subjects),
      hasAnthropicKey: () => true,
      providerEnv: { ANTHROPIC_API_KEY: "test" },
      idGen: () => `public-${++nextId}`,
      featuredRuns: [FEATURED],
      ...(withPassword ? { basicAuthUser: "chad", basicAuthPass: "s3cret" } : {}),
      ...overrides,
    });
  }

  const basic = { authorization: `Basic ${Buffer.from("chad:s3cret").toString("base64")}` };

  it("GET /api/runs is 401 for a visitor and lists every run for a developer", async () => {
    app = build();
    const res = await app.inject({ method: "GET", url: "/api/runs" });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: { message: "unauthorized" } });

    const dev = await app.inject({ method: "GET", url: "/api/runs", headers: basic });
    expect(dev.statusCode).toBe(200);
    expect((dev.json() as Array<{ id: string }>).map((r) => r.id).sort()).toEqual([FEATURED, PRIVATE]);
  });

  it("a visitor can open a featured run (run, events, feedback) but gets the not-found 404 for any other run", async () => {
    app = build();

    expect((await app.inject({ method: "GET", url: `/api/runs/${FEATURED}` })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: `/api/runs/${FEATURED}/events` })).statusCode).toBe(200);
    const fb = { type: "other", note: "looks right" };
    expect((await app.inject({ method: "POST", url: `/api/runs/${FEATURED}/feedback`, payload: fb })).statusCode).toBe(201);

    const hidden = await app.inject({ method: "GET", url: `/api/runs/${PRIVATE}` });
    expect(hidden.statusCode).toBe(404);
    // Same body as a run that doesn't exist, so probing ids confirms nothing.
    expect(hidden.json()).toEqual({ error: { message: `run ${PRIVATE} not found` } });
    expect((await app.inject({ method: "GET", url: `/api/runs/${PRIVATE}/events` })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: `/api/runs/${PRIVATE}/feedback`, payload: fb })).statusCode).toBe(404);

    expect((await app.inject({ method: "GET", url: `/api/runs/${PRIVATE}`, headers: basic })).statusCode).toBe(200);
  });

  it("GET /api/featured lists only the featured runs that exist", async () => {
    app = build({ featuredRuns: [FEATURED, "no-such-run"] });
    const res = await app.inject({ method: "GET", url: "/api/featured" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([{ id: FEATURED, created_at: "2026-09-07T00:00:00.000Z", status: "done", subjects: ["tamoxifen"] }]);
  });

  it("a visitor's own run is readable with the cookie its POST set, and not without it or with a tampered one", async () => {
    app = build();
    const post = await app.inject({ method: "POST", url: "/api/runs", payload: { drug: "aspirin" } });
    expect(post.statusCode).toBe(202);
    const { run_id } = post.json() as { run_id: string };
    const set = post.cookies.find((c) => c.name === "egm_runs");
    expect(set?.httpOnly).toBe(true);
    expect(set?.sameSite).toBe("Lax");
    const cookie = ownedRunsCookie(post);

    expect((await app.inject({ method: "GET", url: `/api/runs/${run_id}`, headers: { cookie } })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: `/api/runs/${run_id}` })).statusCode).toBe(404);
    // Re-signing isn't possible client-side: swapping in another id breaks the HMAC.
    const forged = cookie.replace(encodeURIComponent(run_id), encodeURIComponent(PRIVATE));
    expect(forged).not.toBe(cookie);
    expect((await app.inject({ method: "GET", url: `/api/runs/${PRIVATE}`, headers: { cookie: forged } })).statusCode).toBe(404);

    // A second run keeps the first in the cookie.
    const second = await app.inject({ method: "POST", url: "/api/runs", payload: { drug: "ibuprofen" }, headers: { cookie }, remoteAddress: "10.0.0.9" });
    const both = ownedRunsCookie(second);
    expect((await app.inject({ method: "GET", url: `/api/runs/${run_id}`, headers: { cookie: both } })).statusCode).toBe(200);
    const { run_id: secondId } = second.json() as { run_id: string };
    expect((await app.inject({ method: "GET", url: `/api/runs/${secondId}`, headers: { cookie: both } })).statusCode).toBe(200);
  });

  it("caps public runs per IP and per day, counting only runs that start, and never caps a developer", async () => {
    app = build({ publicRunLimits: { perIpPerDay: 2, perDay: 3 } });
    const post = (remoteAddress: string, payload: object = { drug: "aspirin" }, headers = {}) =>
      app!.inject({ method: "POST", url: "/api/runs", payload, remoteAddress, headers });

    // An invalid request doesn't use up the allowance.
    expect((await post("10.0.0.1", {})).statusCode).toBe(400);
    expect((await post("10.0.0.1")).statusCode).toBe(202);
    expect((await post("10.0.0.1")).statusCode).toBe(202);
    const capped = await post("10.0.0.1");
    expect(capped.statusCode).toBe(429);
    expect((capped.json() as { error: { class: string } }).error.class).toBe("rate_limit");

    // A new IP gets one more before the global daily cap (3) is hit.
    expect((await post("10.0.0.2")).statusCode).toBe(202);
    expect((await post("10.0.0.3")).statusCode).toBe(429);

    expect((await post("10.0.0.3", { drug: "aspirin" }, basic)).statusCode).toBe(202);
  });

  it("a per-day limit of 0 turns public runs off", async () => {
    app = build({ publicRunLimits: { perIpPerDay: 2, perDay: 0 } });
    expect((await app.inject({ method: "POST", url: "/api/runs", payload: { drug: "aspirin" } })).statusCode).toBe(429);
  });

  it("public runs ignore a requested provider and use the server default", async () => {
    const runPipelineFn = vi.fn(async (input: { subjects: string[] }) => fakeDoneRun("ignored", input.subjects));
    app = build({ runPipelineFn, providerEnv: { ANTHROPIC_API_KEY: "test", EGM_ENABLE_GROQ: "1", GROQ_API_KEY: "g" } });

    expect((await app.inject({ method: "POST", url: "/api/runs", payload: { drug: "aspirin", provider: "groq" } })).statusCode).toBe(202);
    expect((await app.inject({ method: "POST", url: "/api/runs", payload: { drug: "aspirin", provider: "groq" }, headers: basic })).statusCode).toBe(202);
    await new Promise((resolve) => setTimeout(resolve, 10));
    const profiles = runPipelineFn.mock.calls.map((c) => (c as unknown[])[2]);
    expect(profiles[0]).not.toBe("groq");
    expect(profiles[1]).toBe("groq");
  });

  it("production without a password fails closed: no listing, no workbench, no login, public demo still works", async () => {
    app = build({ production: true }, false);

    expect((await app.inject({ method: "GET", url: "/api/runs" })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: `/api/runs/${PRIVATE}` })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: `/api/runs/${FEATURED}` })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/api/session" })).json()).toEqual({ workbench: false, login: false });
    const wb = await app.inject({ method: "GET", url: "/workbench" });
    expect(wb.statusCode).toBe(401);
    expect(wb.body).not.toContain("<form");
    expect((await app.inject({ method: "POST", url: "/login", payload: "password=" })).statusCode).toBe(404);
  });

  it("outside production with no password the workbench stays open for local dev", async () => {
    app = build({ production: false }, false);
    expect((await app.inject({ method: "GET", url: "/api/runs" })).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/api/session" })).json()).toEqual({ workbench: true, login: false });
  });
});
