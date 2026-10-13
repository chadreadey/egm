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

/** Fake PubMed + ClinicalTrials.gov sources serving the recorded ustekinumab fixtures. */
async function setupFakeSources(dir: string) {
  const esearchFixture = await readFixture("esearch-ustekinumab.json");
  const efetchFixture = await readFixture("efetch-ustekinumab.xml");
  const ctgovFixture = await readFixture("ctgov-ustekinumab.json");
  const fetchMock = vi.fn(async (url: string) => {
    if (url.includes("esearch")) return new Response(esearchFixture, { status: 200 });
    if (url.includes("efetch")) return new Response(efetchFixture, { status: 200 });
    if (url.includes("/studies")) return new Response(ctgovFixture, { status: 200 });
    throw new Error(`unexpected url ${url}`);
  });
  return {
    http: createHttp({ fetch: fetchMock }),
    cache: createCache({ dir: join(dir, "cache") }),
    taxonomy: await loadTinyTaxonomy(),
    fixture: loadBiosimilarFixture(),
  };
}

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

  it("ships no gap narratives when a quarantined screening batch left too much of the corpus unread", async () => {
    // The production defect this guards: 57 candidates retrieved, three screening batches
    // quarantined, 36 records never read, and the run still shipped "no claims-based evidence
    // exists for X" from the 9 studies that did make it. `status: "partial"` was set and the
    // narratives carried no trace of it. Here two of five candidates go unscreened (40%, past
    // MAX_UNSCREENED_SHARE_FOR_NARRATIVES), so synthesis must refuse to narrate at all.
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
    const cache = createCache({ dir: join(dir, "cache-unscreened") });
    const taxonomy = await loadTinyTaxonomy();
    const fixture = loadBiosimilarFixture();

    // batch_size 2 / concurrency 1 splits the five candidates into three ordered batches, so the
    // middle one can fail on its own while the others screen normally.
    const firstBatch = ["30000001", "30000002"];
    const lastBatch = ["NCT05000002"];
    const fakeAnthropic = createFakeAnthropicClient([
      { text: JSON.stringify({ observations: firstBatch.map((id) => screenObservation(id)) }) },
      { text: "not json" }, // batch 2 (30000003, NCT05000001) — invalid...
      { text: "still not json" }, // ...and invalid on the re-ask, so it quarantines unread
      { text: JSON.stringify({ observations: lastBatch.map((id) => screenObservation(id)) }) },
      // Classification of the three records that were screened, in two batches of 2 and 1.
      {
        text: JSON.stringify({
          classifications: firstBatch.map((id) => ({ id, d: "DESIGN_A", o: ["OUT1"], pop: "adult", geo: "US", ind: "psoriatic arthritis" })),
        }),
      },
      {
        text: JSON.stringify({
          classifications: lastBatch.map((id) => ({ id, d: "DESIGN_A", o: ["OUT1"], pop: "adult", geo: "US", ind: "psoriatic arthritis" })),
        }),
      },
      // No synthesis response is queued: a call here would exhaust the queue and fail the test,
      // which is the point — synthesis must not call the model at all.
    ]);
    const modelClient = createModelClient({ anthropic: fakeAnthropic, model: "fake-model" });

    const events: Array<{ step: string; status: string; counts: Record<string, number> | undefined }> = [];
    const run = await runPipeline(
      { subjects: ["ustekinumab"] },
      {
        http, cache, modelClient, taxonomy, fixture, pubmedConfig,
        throughput: { batch_size: 2, concurrency: 1 },
        now: () => Date.parse("2026-09-07T12:00:00.000Z"),
        idGen: () => "run_unscreened",
      },
      (e) => events.push({ step: e.step, status: e.status, counts: e.counts }),
    );

    expect(run.candidates_count).toBe(5);
    expect(run.included_count).toBe(3);
    const unscreened = run.studies.filter((s) => s.screen === undefined);
    expect(unscreened).toHaveLength(2);

    const screenDone = events.find((e) => e.step === "screen" && e.status === "done");
    expect(screenDone?.counts).toMatchObject({ included: 3, parked: 0, unscreened: 2 });

    // The refusal itself: candidate gap cells were found, none were narrated.
    expect(run.gaps).toEqual([]);
    const synthesizeDone = events.find((e) => e.step === "synthesize" && e.status === "done");
    expect(synthesizeDone?.counts).toMatchObject({ gaps: 0, suppressed_incomplete_evidence: 1 });
    expect(synthesizeDone?.counts?.candidates).toBeGreaterThan(0);
    // No model call, so no synthesize prompt hash — provenance must not imply synthesis ran.
    expect(run.prompt_hashes.synthesize).toBeUndefined();
    expect(run.status).toBe("partial");
  });

  it("routes each stage to its own model and records which model produced what", async () => {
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
    const cache = createCache({ dir: join(dir, "cache-routing") });
    const taxonomy = await loadTinyTaxonomy();
    const fixture = loadBiosimilarFixture();
    const studyIds = ["30000001", "30000002", "30000003", "NCT05000001", "NCT05000002"];

    // A separate fake per stage: whichever client receives a call identifies the stage that ran
    // on it, so routing is observed rather than inferred.
    const screenFake = createFakeAnthropicClient([
      { text: JSON.stringify({ observations: studyIds.map((id) => screenObservation(id)) }) },
    ]);
    const classifyFake = createFakeAnthropicClient([
      {
        text: JSON.stringify({
          classifications: studyIds.map((id) => ({ id, d: "DESIGN_A", o: ["OUT1"], pop: "adult", geo: "US", ind: "psa" })),
        }),
      },
    ]);
    const restFake = createFakeAnthropicClient([
      { text: JSON.stringify({ gaps: [{ q: "q1", why: "w1", d: "d1" }, { q: "q2", why: "w2", d: "d2" }] }) },
    ]);

    const run = await runPipeline(
      { subjects: ["ustekinumab"] },
      {
        http,
        cache,
        modelClient: createModelClient({ anthropic: restFake, model: "expensive-model" }),
        modelId: "expensive-model",
        taxonomy,
        fixture,
        pubmedConfig,
        now: () => Date.parse("2026-09-07T12:00:00.000Z"),
        idGen: () => "run_routed",
        stageModels: {
          screen: { client: createModelClient({ anthropic: screenFake, model: "cheap-model" }), modelId: "cheap-model" },
          classify: { client: createModelClient({ anthropic: classifyFake, model: "middle-model" }), modelId: "middle-model" },
        },
      },
      () => {},
    );

    expect(screenFake.calls).toHaveLength(1);
    expect(classifyFake.calls).toHaveLength(1);
    expect(restFake.calls).toHaveLength(1); // synthesis only — the agenda miner found nothing to mine
    expect(screenFake.calls[0]!.model).toBe("cheap-model");
    expect(classifyFake.calls[0]!.model).toBe("middle-model");
    expect(restFake.calls[0]!.model).toBe("expensive-model");

    // Provenance answers "which model produced this observation" without knowing the defaults.
    expect(run.model_ids).toEqual({
      screen: "cheap-model",
      classify: "middle-model",
      synthesize: "expensive-model",
      research_agenda: "expensive-model",
    });
    expect(run.model_id).toBe("expensive-model");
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

// EGM-37: the run states the retrieval ceiling it ran under, per query, so a candidate set can
// be re-derived from the stored run alone (ADR-026).
describe("runPipeline — retrieval cap", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "egm-orchestrator-cap-test-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("passes deps.retrievalCap to retrieval and records it on every executed query", async () => {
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
    // No model responses: every LLM stage quarantines, which is fine — retrieval provenance is
    // recorded before any of them run.
    const modelClient = createModelClient({ anthropic: createFakeAnthropicClient([]), model: "fake-model" });

    const run = await runPipeline(
      { subjects: ["ustekinumab"] },
      { http, cache, modelClient, taxonomy, fixture, pubmedConfig, retrievalCap: 50, idGen: () => "run_cap" },
      () => {},
    );

    expect(run.queries.length).toBeGreaterThan(0);
    for (const q of run.queries) {
      expect(q.cap).toBe(50);
      expect(typeof q.fetched_count).toBe("number");
    }
    const esearchUrl = fetchMock.mock.calls.map(([u]) => u).find((u) => u.includes("esearch"))!;
    expect(new URL(esearchUrl).searchParams.get("retmax")).toBe("50");
  });
  it("records the resolved subject and screens by the run's drug-role scope", async () => {
    const { http, cache, taxonomy, fixture } = await setupFakeSources(dir);
    const studyIds = ["30000001", "30000002", "30000003", "NCT05000001", "NCT05000002"];
    const outOfScope = "30000003";
    const inScope = studyIds.filter((id) => id !== outOfScope);
    const screenResponse = {
      text: JSON.stringify({
        observations: studyIds.map((id) => screenObservation(id, { drug_role: id === outOfScope ? "intervention" : "comparator" })),
      }),
    };
    const classifyResponse = {
      text: JSON.stringify({
        classifications: inScope.map((id) => ({ id, d: "DESIGN_A", o: ["OUT1"], pop: "adult", geo: "US", ind: "psoriatic arthritis" })),
      }),
    };
    const synthesizeResponse = { text: JSON.stringify({ gaps: [{ q: "q1", why: "w1", d: "d1" }, { q: "q2", why: "w2", d: "d2" }] }) };
    const fakeAnthropic = createFakeAnthropicClient([screenResponse, classifyResponse, synthesizeResponse]);
    const modelClient = createModelClient({ anthropic: fakeAnthropic, model: "fake-model" });

    const run = await runPipeline(
      { subjects: ["ustekinumab"], drug_roles: ["comparator"] },
      { http, cache, modelClient, taxonomy, fixture, pubmedConfig, now: () => Date.parse("2026-09-07T12:00:00.000Z"), idGen: () => "run_scope" },
    );

    expect(run.taxonomy_subject).toMatchObject({ modality: "biosimilar", has_substitutable_alternative: true });
    expect(run.taxonomy_subject!.basis).toMatch(/biosimilar alternatives exist/);
    const excluded = run.studies.find((s) => s.id === outOfScope)!;
    expect(excluded.screen).toMatchObject({ include: false, rule: "S-08" });
    expect(run.included_count).toBe(4);
    // The synthesis prompt was told how complete retrieval was, not left to assume it.
    const synthUser = String(fakeAnthropic.calls[2]!.messages[0]!.content);
    expect(synthUser).toMatch(/^(COMPLETE|INCOMPLETE|UNREPORTED) —/m);
    expect(synthUser).not.toContain("UNREPORTED — every retrieved record was screened");
    // The narratives are told the map is role-scoped, so absence is never claimed for the drug as a whole.
    expect(synthUser).toContain("only records where the drug's role is comparator");
    expect(synthUser).toContain("1 screened record was excluded for another drug role");
  });
});
