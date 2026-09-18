// Provider-profile route tests: GET /api/providers shape, POST /api/runs provider selection
// (unknown id -> 400, known-but-unavailable id -> 503 naming the exact env var), and that two
// queued runs naming two different profiles each get a model client built from their own
// profile (via an injected runPipelineFn spy — never the real pipeline or network).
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
    queries: [],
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
    timings: {},
  };
}

describe("GET /api/providers", () => {
  let dir: string;
  let app: FastifyInstance;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "egm-providers-test-"));
  });

  afterEach(async () => {
    await app?.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("returns { default, profiles } with booleans only — never a key value", async () => {
    const store = createStore(join(dir, "egm.db"));
    app = buildApp({ store, providerEnv: { EGM_ENABLE_GROQ: "1", GROQ_API_KEY: "gsk_super_secret" } });

    const res = await app.inject({ method: "GET", url: "/api/providers" });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { default: string; profiles: Array<{ id: string; available: boolean }> };
    expect(body.default).toBe("claude"); // Claude Sonnet 5 is the base model
    expect(body.profiles.some((p) => p.id === "groq" && p.available)).toBe(true);
    expect(res.body).not.toContain("gsk_super_secret");
  });

  it("defaults elsewhere when EGM_DEFAULT_PROVIDER is set", async () => {
    const store = createStore(join(dir, "egm.db"));
    app = buildApp({ store, providerEnv: { EGM_DEFAULT_PROVIDER: "claude", ANTHROPIC_API_KEY: "k" } });

    const res = await app.inject({ method: "GET", url: "/api/providers" });
    const body = res.json() as { default: string };
    expect(body.default).toBe("claude");
  });
});

describe("POST /api/runs — provider selection", () => {
  let dir: string;
  let app: FastifyInstance;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "egm-providers-test-"));
  });

  afterEach(async () => {
    await app?.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("400s on an unknown provider id, naming the valid ids", async () => {
    const store = createStore(join(dir, "egm.db"));
    app = buildApp({ store, providerEnv: { EGM_ENABLE_GROQ: "1", GROQ_API_KEY: "k" }, hasAnthropicKey: () => true });

    const res = await app.inject({
      method: "POST",
      url: "/api/runs",
      payload: { drug: "ustekinumab", provider: "made-up" },
    });
    expect(res.statusCode).toBe(400);
    const body = res.json() as { error: { message: string } };
    expect(body.error.message).toContain("made-up");
    expect(body.error.message).toContain("groq");
    expect(body.error.message).toContain("claude");
    expect(body.error.message).toContain("openai");
  });

  it("503s naming the exact missing env var when a known provider is unavailable", async () => {
    const store = createStore(join(dir, "egm.db"));
    // kimi-groq available (irrelevant to this request), claude is not.
    app = buildApp({ store, providerEnv: { EGM_ENABLE_GROQ: "1", GROQ_API_KEY: "k" }, hasAnthropicKey: () => true });

    const res = await app.inject({
      method: "POST",
      url: "/api/runs",
      payload: { drug: "ustekinumab", provider: "claude" },
    });
    expect(res.statusCode).toBe(503);
    const body = res.json() as { error: { class: string; message: string } };
    expect(body.error.class).toBe("config");
    expect(body.error.message).toContain("ANTHROPIC_API_KEY");
    expect(body.error.message).toContain("claude");
  });

  it("202s and enqueues when the requested provider is available", async () => {
    const store = createStore(join(dir, "egm.db"));
    const runPipelineFn = vi.fn(async (input: { subjects: string[] }) => fakeDoneRun("ignored", input.subjects));
    app = buildApp({
      store,
      runPipelineFn,
      providerEnv: { EGM_ENABLE_GROQ: "1", GROQ_API_KEY: "k", ANTHROPIC_API_KEY: "k2" },
      hasAnthropicKey: () => true,
      idGen: () => "run_provider_1",
    });

    const res = await app.inject({
      method: "POST",
      url: "/api/runs",
      payload: { drug: "ustekinumab", provider: "claude" },
    });
    expect(res.statusCode).toBe(202);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(runPipelineFn).toHaveBeenCalledWith(
      expect.objectContaining({ subjects: ["ustekinumab"] }),
      expect.any(Function),
      "claude",
    );
  });

  it("two queued runs naming two different providers each get a client built from their own profile", async () => {
    const store = createStore(join(dir, "egm.db"));
    const seenProfiles: string[] = [];
    // A deps-factory spy standing in for apps/api/src/deps.ts's createRunPipelineDeps: records
    // which profile id it was built for, never touches the real network.
    const runPipelineFn = vi.fn(async (input: { subjects: string[] }, _onEvent: unknown, profileId: string) => {
      seenProfiles.push(profileId);
      return fakeDoneRun("ignored", input.subjects);
    });
    app = buildApp({
      store,
      runPipelineFn,
      providerEnv: { EGM_ENABLE_GROQ: "1", GROQ_API_KEY: "k", ANTHROPIC_API_KEY: "k2" },
      hasAnthropicKey: () => true,
      idGen: () => `run_${seenProfiles.length}`,
    });

    await app.inject({ method: "POST", url: "/api/runs", payload: { drug: "ustekinumab", provider: "groq" } });
    await app.inject({ method: "POST", url: "/api/runs", payload: { drug: "adalimumab", provider: "claude" } });
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(seenProfiles).toEqual(["groq", "claude"]);
  });
});

describe("boot with no keys configured", () => {
  it("answers /health ok even with an empty providerEnv", async () => {
    const dir = await mkdtemp(join(tmpdir(), "egm-providers-boot-test-"));
    const store = createStore(join(dir, "egm.db"));
    const app = buildApp({ store, providerEnv: {}, hasAnthropicKey: () => false });

    const res = await app.inject({ method: "GET", url: "/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });

    await app.close();
    await rm(dir, { recursive: true, force: true });
  });
});
