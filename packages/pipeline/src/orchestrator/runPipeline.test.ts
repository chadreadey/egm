import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadTaxonomy, type MapRunInput } from "@egm/shared";
import { createHttp } from "../retrieval/http.js";
import { createCache } from "../retrieval/cache.js";
import { RetrievalError } from "../retrieval/errors.js";
import { loadBiosimilarFixture } from "../synonyms/purpleBook.js";
import { createModelClient } from "../llm/client.js";
import { createFakeAnthropicClient, screenObservation } from "../llm/testUtils.js";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { runPipeline } from "./runPipeline.js";

const here = fileURLToPath(new URL(".", import.meta.url));
const retrievalFixturesDir = join(here, "..", "retrieval", "..", "..", "fixtures", "retrieval");

async function readFixture(name: string): Promise<string> {
  return readFile(join(retrievalFixturesDir, name), "utf8");
}

const tinyTaxonomyPath = join(here, "..", "..", "fixtures", "llm", "tiny-taxonomy.json");

async function loadTinyTaxonomy() {
  const raw = await readFile(tinyTaxonomyPath, "utf8");
  return loadTaxonomy(JSON.parse(raw));
}

const pubmedConfig = { tool: "evidence-gap-mapper", email: "you@example.com" };

describe("runPipeline", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "egm-orchestrator-test-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("assembles a done MapRun end to end with fake retrieval + fake model", async () => {
    const esearchFixture = await readFixture("esearch-ustekinumab.json");
    const efetchFixture = await readFixture("efetch-ustekinumab.xml");
    const ctgovFixture = await readFixture("ctgov-ustekinumab.json");

    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("esearch")) return new Response(esearchFixture, { status: 200 });
      if (url.includes("efetch")) return new Response(efetchFixture, { status: 200 });
      if (url.includes("/studies")) return new Response(ctgovFixture, { status: 200 });
      throw new Error(`unexpected url ${url}`);
    });

    const http = createHttp({ fetch: fetchMock });
    const cache = createCache({ dir: join(dir, "cache") });
    const taxonomy = await loadTinyTaxonomy();
    const fixture = loadBiosimilarFixture();

    const studyIds = ["30000001", "30000002", "30000003", "NCT05000001", "NCT05000002"];

    const screenResponse = {
      text: JSON.stringify({
        observations: studyIds.map((id) => screenObservation(id)),
      }),
    };
    const classifyResponse = {
      text: JSON.stringify({
        classifications: studyIds.map((id) => ({
          id,
          d: "DESIGN_A",
          o: ["OUT1"],
          pop: "adult",
          geo: "US",
          ind: "psoriatic arthritis",
        })),
      }),
    };
    // The tiny taxonomy's matrix holds exactly two candidates (OUT1 x DESIGN_A partial, OUT2 x
    // DESIGN_A gap), so synthesis asks for exactly two narratives — never a padded three.
    const synthesizeResponse = {
      text: JSON.stringify({
        gaps: [
          { q: "q1", why: "why1", d: "d1" },
          { q: "q2", why: "why2", d: "d2" },
        ],
      }),
    };

    const fakeAnthropic = createFakeAnthropicClient([screenResponse, classifyResponse, synthesizeResponse]);
    const modelClient = createModelClient({ anthropic: fakeAnthropic, model: "fake-model" });

    const input: MapRunInput = { subjects: ["ustekinumab"] };
    const events: string[] = [];
    const progressEvents: Array<{ step: string; counts: Record<string, number> | undefined }> = [];

    const run = await runPipeline(
      input,
      { http, cache, modelClient, taxonomy, fixture, pubmedConfig, now: () => Date.parse("2026-09-07T12:00:00.000Z"), idGen: () => "run_1" },
      (e) => {
        events.push(`${e.step}:${e.status}`);
        if (e.status === "progress") progressEvents.push({ step: e.step, counts: e.counts });
      },
    );

    expect(run.id).toBe("run_1");
    expect(run.status).toBe("done");
    expect(run.candidates_count).toBe(5);
    expect(run.included_count).toBe(5);
    expect(run.studies).toHaveLength(5);
    expect(run.gaps).toHaveLength(2);
    expect(run.prompt_hashes.screen_sheet).toBeDefined();
    expect(run.queries.length).toBeGreaterThan(0);
    expect(run.queries.every((q) => typeof q.query_string === "string" && q.query_string.length > 0)).toBe(true);
    expect(run.prompt_hashes.screen).toBeDefined();
    expect(run.prompt_hashes.classify).toBeDefined();
    expect(run.prompt_hashes.synthesize).toBeDefined();
    expect(run.prompt_hashes.research_agenda).toBeDefined();
    expect(run.timings.retrieve).toBeDefined();
    expect(run.timings.screen).toBeDefined();
    expect(run.timings.classify).toBeDefined();
    expect(run.timings.matrix).toBeDefined();
    expect(run.timings.synthesize).toBeDefined();
    expect(run.timings.research_agenda).toBeDefined();
    expect(events).toContain("retrieve:started");
    expect(events).toContain("retrieve:done");
    expect(events).toContain("synthesize:done");
    expect(events[events.length - 1]).toBe("research_agenda:done");

    // Every batched/queried step reports at least one progress tick, each with a well-formed
    // {done, total} pair, and the screen/classify steps land on 5/5 (all 5 studies in one batch).
    for (const step of ["retrieve", "screen", "classify", "synthesize", "research_agenda"]) {
      const stepProgress = progressEvents.filter((p) => p.step === step);
      expect(stepProgress.length).toBeGreaterThan(0);
      for (const p of stepProgress) {
        expect(p.counts?.total).toBeGreaterThan(0);
        expect(p.counts?.done ?? 0).toBeLessThanOrEqual(p.counts?.total ?? 0);
      }
    }
    const screenProgress = progressEvents.filter((p) => p.step === "screen");
    expect(screenProgress[screenProgress.length - 1]!.counts).toEqual({ done: 5, total: 5 });
    const classifyProgress = progressEvents.filter((p) => p.step === "classify");
    expect(classifyProgress[classifyProgress.length - 1]!.counts).toEqual({ done: 5, total: 5 });
  });

  it("counts only matrix-eligible studies as included, reporting review-parked records separately", async () => {
    const esearchFixture = await readFixture("esearch-ustekinumab.json");
    const efetchFixture = await readFixture("efetch-ustekinumab.xml");
    const ctgovFixture = await readFixture("ctgov-ustekinumab.json");

    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("esearch")) return new Response(esearchFixture, { status: 200 });
      if (url.includes("efetch")) return new Response(efetchFixture, { status: 200 });
      if (url.includes("/studies")) return new Response(ctgovFixture, { status: 200 });
      throw new Error(`unexpected url ${url}`);
    });

    const http = createHttp({ fetch: fetchMock });
    const cache = createCache({ dir: join(dir, "cache-parked") });
    const taxonomy = await loadTinyTaxonomy();
    const fixture = loadBiosimilarFixture();
    const studyIds = ["30000001", "30000002", "30000003", "NCT05000001", "NCT05000002"];
    const parkedId = "30000003";

    const fakeAnthropic = createFakeAnthropicClient([
      {
        text: JSON.stringify({
          // One record the model could not read: routed to review (S-07), never excluded.
          observations: studyIds.map((id) =>
            id === parkedId ? screenObservation(id, { human_subjects: "unclear" }) : screenObservation(id),
          ),
        }),
      },
      {
        text: JSON.stringify({
          classifications: studyIds.map((id) => ({ id, d: "DESIGN_A", o: ["OUT1"], pop: "adult", geo: "US", ind: "psoriatic arthritis" })),
        }),
      },
      { text: JSON.stringify({ gaps: [{ q: "q1", why: "why1", d: "d1" }, { q: "q2", why: "why2", d: "d2" }] }) },
    ]);
    const modelClient = createModelClient({ anthropic: fakeAnthropic, model: "fake-model" });

    const progressEvents: Array<{ step: string; status: string; counts: Record<string, number> | undefined }> = [];
    const run = await runPipeline(
      { subjects: ["ustekinumab"] },
      { http, cache, modelClient, taxonomy, fixture, pubmedConfig, now: () => Date.parse("2026-09-07T12:00:00.000Z"), idGen: () => "run_parked" },
      (e) => progressEvents.push({ step: e.step, status: e.status, counts: e.counts }),
    );

    const parked = run.studies.find((s) => s.id === parkedId)!;
    expect(parked.screen?.include).toBe(true); // never an exclusion
    expect(parked.needs_review).toBe(true);

    // The parked record is out of the matrix, so it must be out of included_count too.
    expect(run.included_count).toBe(4);
    expect(run.candidates_count).toBe(5);
    const screenDone = progressEvents.find((e) => e.step === "screen" && e.status === "done");
    expect(screenDone?.counts).toMatchObject({ included: 4, parked: 1 });
  });

  it("marks the run failed with error.class circuit_open on a forced NCBI breaker trip, with no guessed cause in the message", async () => {
    const http = { get: vi.fn(async () => { throw new RetrievalError("circuit_open", 'circuit open for host "eutils.ncbi.nlm.nih.gov"'); }) };
    const cache = createCache({ dir: join(dir, "cache2") });
    const taxonomy = await loadTinyTaxonomy();
    const fixture = loadBiosimilarFixture();
    const fakeAnthropic = createFakeAnthropicClient([]);
    const modelClient = createModelClient({ anthropic: fakeAnthropic, model: "fake-model" });

    const run = await runPipeline(
      { subjects: ["ustekinumab"] },
      { http, cache, modelClient, taxonomy, fixture, pubmedConfig, idGen: () => "run_2" },
    );

    expect(run.status).toBe("failed");
    expect(run.error?.class).toBe("circuit_open");
    expect(run.error?.message.toLowerCase()).not.toContain("timeout");
  });
});
