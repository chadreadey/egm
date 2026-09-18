// Reliability-rule tests (docs/03-engineering/reliability.md): a quarantined classify batch
// yields status "partial" with a needs_review study and a quarantined_batches entry; a forced
// NCBI circuit-open yields status "failed" with error.class "circuit_open" and no guessed-cause
// wording (FM-7). Runs the real pipeline (fake retrieval + fake model) through the real
// runPipeline, exactly as production wiring does — only the network/model layers are faked.
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadTaxonomy, type MapRunInput, type Taxonomy } from "@egm/shared";
import {
  createCache,
  createHttp,
  createModelClient,
  isRetrievalError,
  loadBiosimilarFixture,
  runPipeline,
  RetrievalError,
} from "@egm/pipeline";
import { createFakeAnthropicClient, screenObservation } from "./testHelpers.js";

const here = fileURLToPath(new URL(".", import.meta.url));
const retrievalFixturesDir = join(here, "..", "..", "..", "..", "packages", "pipeline", "fixtures", "retrieval");

async function readFixture(name: string): Promise<string> {
  return readFile(join(retrievalFixturesDir, name), "utf8");
}

const TINY_TAXONOMY = {
  version: "test-tiny-v1",
  profile: "test",
  outcomes: [{ code: "OUT1", label: "Outcome One", definition: "test outcome one", applies_to: "all" }],
  designs: [
    { code: "DESIGN_A", label: "Design A", definition: "test design a", primary_evidence: true },
  ],
  gap_rules: { primary_evidence_columns: ["DESIGN_A"], non_suppressing_columns: [] },
};

const pubmedConfig = { tool: "evidence-gap-mapper", email: "you@example.com" };

describe("reliability: quarantine -> partial", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "egm-reliability-test-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("a classify batch that fails validation twice quarantines and the run is status partial", async () => {
    const esearchFixture = await readFixture("esearch-ustekinumab.json");
    const efetchFixture = await readFixture("efetch-ustekinumab.xml");
    const ctgovFixture = await readFixture("ctgov-ustekinumab.json");

    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("esearch")) return new Response(esearchFixture, { status: 200 });
      if (url.includes("efetch")) return new Response(efetchFixture, { status: 200 });
      if (url.includes("/studies")) return new Response(ctgovFixture, { status: 200 });
      throw new Error(`unexpected url: ${url}`);
    });

    const http = createHttp({ fetch: fetchMock });
    const cache = createCache({ dir: join(dir, "retrieval-cache") });
    const taxonomy: Taxonomy = loadTaxonomy(TINY_TAXONOMY);
    const fixture = loadBiosimilarFixture();

    const studyIds = ["30000001", "30000002", "30000003", "NCT05000001", "NCT05000002"];

    const screenResponse = {
      text: JSON.stringify({ observations: studyIds.map((id) => screenObservation(id)) }),
    };
    // classify: both attempts (initial + one re-ask) return invalid JSON -> quarantine.
    const invalidClassifyResponse = { text: "not json at all" };
    const synthesizeResponse = {
      text: JSON.stringify({
        // With classify quarantined the matrix holds one candidate cell, so one narrative.
        gaps: [{ q: "q1", why: "why1", d: "d1" }],
      }),
    };

    const fakeAnthropic = createFakeAnthropicClient([
      screenResponse,
      invalidClassifyResponse,
      invalidClassifyResponse,
      synthesizeResponse,
    ]);
    const modelClient = createModelClient({ anthropic: fakeAnthropic, model: "fake-model" });

    const input: MapRunInput = { subjects: ["ustekinumab"] };

    const run = await runPipeline(input, {
      http,
      cache,
      modelClient,
      taxonomy,
      fixture,
      pubmedConfig,
      idGen: () => "run_partial_1",
    });

    expect(run.status).toBe("partial");
    expect(run.quarantined_batches?.length).toBeGreaterThan(0);
    const classifyQuarantine = run.quarantined_batches?.find((q) => q.stage === "classify");
    expect(classifyQuarantine).toBeDefined();
    expect(classifyQuarantine?.record_ids.length).toBeGreaterThan(0);
    // Synthesis gets exactly the candidates the matrix holds, so it is not what made this partial.
    expect(run.quarantined_batches?.find((q) => q.stage === "synthesize")).toBeUndefined();

    const needsReview = run.studies.filter((s) => s.needs_review === true);
    expect(needsReview.length).toBeGreaterThan(0);
  });
});

describe("reliability: circuit_open -> failed", () => {
  it("a forced NCBI circuit-open yields status failed with error.class circuit_open and no guessed cause", async () => {
    const http = {
      get: vi.fn(async () => {
        throw new RetrievalError("circuit_open", 'circuit open for host "eutils.ncbi.nlm.nih.gov" — too many consecutive failures');
      }),
    };
    const cache = createCache({ dir: "" }); // never reached (http throws first)
    const taxonomy: Taxonomy = loadTaxonomy(TINY_TAXONOMY);
    const fixture = loadBiosimilarFixture();
    const fakeAnthropic = createFakeAnthropicClient([]);
    const modelClient = createModelClient({ anthropic: fakeAnthropic, model: "fake-model" });

    const run = await runPipeline(
      { subjects: ["ustekinumab"] },
      { http, cache, modelClient, taxonomy, fixture, pubmedConfig, idGen: () => "run_failed_1" },
    );

    expect(run.status).toBe("failed");
    expect(run.error).toBeDefined();
    expect(run.error?.class).toBe("circuit_open");
    expect(isRetrievalError).toBeDefined();
    const message = run.error?.message.toLowerCase() ?? "";
    // FM-7: never a guessed cause. This is a circuit-open, not a "timeout" — the message must
    // not claim otherwise.
    expect(message).not.toContain("timeout");
  });
});
