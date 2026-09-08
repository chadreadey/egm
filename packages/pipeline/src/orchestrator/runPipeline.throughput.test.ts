// Proves runPipeline.ts actually threads `deps.throughput` (provider.ts's ThroughputHints —
// batch_size/concurrency/tokens_per_minute) into every batched LLM stage call, and folds it
// (plus the summed retry count) into `run.timings` for provenance. Spies on the stage
// functions directly (via vi.mock) rather than running the real screen/classify/synthesize
// logic — this test is only about what runPipeline.ts passes through, not stage behavior
// (which screen.test.ts / classify.test.ts / etc. already cover).
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadTaxonomy, type MapRunInput } from "@egm/shared";

const { screenStudies, classifyStudies, synthesize, mineResearchAgenda } = vi.hoisted(() => ({
  screenStudies: vi.fn(),
  classifyStudies: vi.fn(),
  synthesize: vi.fn(),
  mineResearchAgenda: vi.fn(),
}));

vi.mock("../stages/index.js", () => ({
  screenStudies,
  classifyStudies,
  synthesize,
  mineResearchAgenda,
}));

const { createHttp } = await import("../retrieval/http.js");
const { createCache } = await import("../retrieval/cache.js");
const { loadBiosimilarFixture } = await import("../synonyms/purpleBook.js");
const { createModelClient } = await import("../llm/client.js");
const { createFakeAnthropicClient } = await import("../llm/testUtils.js");
const { runPipeline } = await import("./runPipeline.js");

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

describe("runPipeline — throughput pass-through", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "egm-throughput-test-"));
    screenStudies.mockReset();
    classifyStudies.mockReset();
    synthesize.mockReset();
    mineResearchAgenda.mockReset();

    screenStudies.mockResolvedValue({ studies: [], quarantined: [], prompt_hash: "h_screen", timing_ms: 1, retries: 2 });
    classifyStudies.mockResolvedValue({ studies: [], quarantined: [], prompt_hash: "h_classify", timing_ms: 1, retries: 3 });
    synthesize.mockResolvedValue({ gaps: [], prompt_hash: "h_synth", timing_ms: 1, retries: 1 });
    mineResearchAgenda.mockResolvedValue({ items: [], quarantined: [], prompt_hash: "h_agenda", timing_ms: 1, retries: 0 });
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("passes throughput.batch_size/concurrency into screen and classify, concurrency into research-agenda mining", async () => {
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
    const fakeAnthropic = createFakeAnthropicClient([]);
    const modelClient = createModelClient({ anthropic: fakeAnthropic, model: "fake-model" });

    const input: MapRunInput = { subjects: ["ustekinumab"] };
    const throughput = { batch_size: 4, concurrency: 1, tokens_per_minute: 8000 };

    const run = await runPipeline(
      input,
      {
        http,
        cache,
        modelClient,
        taxonomy,
        fixture,
        pubmedConfig,
        throughput,
        now: () => Date.parse("2026-09-07T12:00:00.000Z"),
        idGen: () => "run_throughput",
      },
    );

    expect(screenStudies).toHaveBeenCalledTimes(1);
    expect(screenStudies.mock.calls[0]![0]).toMatchObject({ batchSize: 4, concurrency: 1 });

    expect(classifyStudies).toHaveBeenCalledTimes(1);
    expect(classifyStudies.mock.calls[0]![0]).toMatchObject({ batchSize: 4, concurrency: 1 });

    expect(mineResearchAgenda).toHaveBeenCalledTimes(1);
    expect(mineResearchAgenda.mock.calls[0]![0]).toMatchObject({ concurrency: 1 });

    // Provenance: total retries summed across every stage, and the throughput hints used.
    expect(run.timings.model_retries).toBe(2 + 3 + 1 + 0);
    expect(run.timings.throughput_batch_size).toBe(4);
    expect(run.timings.throughput_concurrency).toBe(1);
    expect(run.timings.throughput_tokens_per_minute).toBe(8000);
  });

  it("omits throughput_* timings and leaves stage batch/concurrency at their own defaults when deps.throughput is unset", async () => {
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
    const cache = createCache({ dir: join(dir, "cache2") });
    const taxonomy = await loadTinyTaxonomy();
    const fixture = loadBiosimilarFixture();
    const fakeAnthropic = createFakeAnthropicClient([]);
    const modelClient = createModelClient({ anthropic: fakeAnthropic, model: "fake-model" });

    const run = await runPipeline(
      { subjects: ["ustekinumab"] },
      { http, cache, modelClient, taxonomy, fixture, pubmedConfig, idGen: () => "run_no_throughput" },
    );

    expect(screenStudies.mock.calls[0]![0].batchSize).toBeUndefined();
    expect(screenStudies.mock.calls[0]![0].concurrency).toBeUndefined();
    expect(run.timings.throughput_batch_size).toBeUndefined();
    expect(run.timings.throughput_concurrency).toBeUndefined();
    expect(run.timings.throughput_tokens_per_minute).toBeUndefined();
    expect(run.timings.model_retries).toBe(2 + 3 + 1 + 0);
  });
});
