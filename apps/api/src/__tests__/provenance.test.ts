// Provenance contract test (EGM-3/EGM-12; docs/03-engineering/api-contracts.md
// "Provenance guarantees"): run the pipeline end to end with fake retrieval + fake model,
// persist the resulting MapRun to a temp SQLite file, reload it with NO deps available, and
// confirm the stored run is a complete, faithful, re-renderable record.
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadTaxonomy, buildMatrix, type MapRunInput, type Taxonomy } from "@egm/shared";
import {
  createCache,
  createHttp,
  createModelClient,
  loadBiosimilarFixture,
  runPipeline,
  M1_TAXONOMY_SUBJECT,
} from "@egm/pipeline";
import { createStore } from "../db.js";
import { createFakeAnthropicClient } from "./testHelpers.js";

const here = fileURLToPath(new URL(".", import.meta.url));
// apps/api/src/__tests__ -> packages/pipeline/fixtures/retrieval (read-only: reusing an
// existing, finished unit's test fixtures, never modifying them).
const retrievalFixturesDir = join(here, "..", "..", "..", "..", "packages", "pipeline", "fixtures", "retrieval");

async function readFixture(name: string): Promise<string> {
  return readFile(join(retrievalFixturesDir, name), "utf8");
}

const TINY_TAXONOMY = {
  version: "test-tiny-v1",
  profile: "test",
  outcomes: [
    { code: "OUT1", label: "Outcome One", definition: "test outcome one", applies_to: "all" },
    { code: "OUT2", label: "Outcome Two", definition: "test outcome two", applies_to: "all" },
  ],
  designs: [
    { code: "DESIGN_A", label: "Design A", definition: "test design a", primary_evidence: true },
    { code: "DESIGN_B", label: "Design B", definition: "test design b", primary_evidence: false },
  ],
  gap_rules: { primary_evidence_columns: ["DESIGN_A"], non_suppressing_columns: ["DESIGN_B"] },
};

const pubmedConfig = { tool: "evidence-gap-mapper", email: "you@example.com" };

describe("provenance contract", () => {
  let dir: string;
  let dbPath: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "egm-provenance-test-"));
    dbPath = join(dir, "egm.db");
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("stores a MapRun that is fully re-renderable with zero external calls", async () => {
    const esearchFixture = await readFixture("esearch-ustekinumab.json");
    const efetchFixture = await readFixture("efetch-ustekinumab.xml");
    const ctgovFixture = await readFixture("ctgov-ustekinumab.json");

    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("esearch")) return new Response(esearchFixture, { status: 200 });
      if (url.includes("efetch")) return new Response(efetchFixture, { status: 200 });
      if (url.includes("/studies")) return new Response(ctgovFixture, { status: 200 });
      throw new Error(`unexpected url in provenance test: ${url}`);
    });

    const http = createHttp({ fetch: fetchMock });
    const cache = createCache({ dir: join(dir, "retrieval-cache") });
    const taxonomy: Taxonomy = loadTaxonomy(TINY_TAXONOMY);
    const fixture = loadBiosimilarFixture();

    // 5 candidates come back from retrieval (3 pubmed + 2 ctgov, per the shared fixture set).
    // Exclude one at screening so the "every excluded study has a non-empty reason" assertion
    // has something to check against a real exclusion, not just a vacuous pass.
    const studyIds = ["30000001", "30000002", "30000003", "NCT05000001", "NCT05000002"];
    const excludedId = "NCT05000001";
    const includedIds = studyIds.filter((id) => id !== excludedId);

    const screenResponse = {
      text: JSON.stringify({
        decisions: studyIds.map((id) =>
          id === excludedId
            ? { id, include: false, reason: "wrong drug — different biologic entirely" }
            : { id, include: true, reason: "right drug, in scope" },
        ),
      }),
    };
    const classifyResponse = {
      text: JSON.stringify({
        classifications: includedIds.map((id) => ({
          id,
          d: "DESIGN_A",
          o: ["OUT1"],
          pop: "adult",
          geo: "US",
          ind: "psoriatic arthritis",
        })),
      }),
    };
    const synthesizeResponse = {
      text: JSON.stringify({
        gaps: [
          { q: "q1", why: "why1", d: "d1" },
          { q: "q2", why: "why2", d: "d2" },
          { q: "q3", why: "why3", d: "d3" },
        ],
      }),
    };

    const fakeAnthropic = createFakeAnthropicClient([screenResponse, classifyResponse, synthesizeResponse]);
    const modelClient = createModelClient({ anthropic: fakeAnthropic, model: "fake-model-provenance" });

    const input: MapRunInput = { subjects: ["ustekinumab"] };

    const run = await runPipeline(input, {
      http,
      cache,
      modelClient,
      taxonomy,
      fixture,
      pubmedConfig,
      now: () => Date.parse("2026-09-07T12:00:00.000Z"),
      idGen: () => "run_provenance_1",
    });

    expect(run.status).toBe("done");

    const matrixDuringRun = buildMatrix(run.studies, taxonomy, M1_TAXONOMY_SUBJECT);

    // --- Persist, then reload from a FRESH store handle over the SAME file (no deps carried
    // over — this is the "stored run must be re-renderable with zero external calls" test). ---
    const writeStore = createStore(dbPath);
    writeStore.insertRun(run.id, run.input, run.created_at);
    writeStore.updateRun(run);
    writeStore.close();

    const readStore = createStore(dbPath);
    const reloaded = readStore.getRun(run.id);
    readStore.close();

    expect(reloaded).toBeDefined();
    if (!reloaded) throw new Error("unreachable");

    // The matrix is a pure function of (studies, taxonomy, subject) — no network, no LLM, no
    // clock. Rebuilding it from the reloaded record must be byte-for-byte identical to the
    // matrix built during the live run.
    const matrixFromStorage = buildMatrix(reloaded.studies, taxonomy, M1_TAXONOMY_SUBJECT);
    expect(matrixFromStorage).toEqual(matrixDuringRun);

    // Every executed query string is present verbatim.
    expect(reloaded.queries.length).toBeGreaterThan(0);
    for (const q of reloaded.queries) {
      expect(typeof q.query_string).toBe("string");
      expect(q.query_string.length).toBeGreaterThan(0);
    }
    // Real ustekinumab synonyms (base clause) must appear in every logged PubMed query string.
    const pubmedQueries = reloaded.queries.filter((q) => q.source === "pubmed");
    expect(pubmedQueries.length).toBeGreaterThan(0);
    for (const q of pubmedQueries) {
      expect(q.query_string.toLowerCase()).toContain("ustekinumab");
    }

    // Every excluded study has a non-empty reason.
    const excluded = reloaded.studies.filter((s) => s.screen?.include === false);
    expect(excluded.length).toBeGreaterThan(0);
    for (const s of excluded) {
      expect(s.screen?.reason).toBeDefined();
      expect((s.screen?.reason ?? "").length).toBeGreaterThan(0);
    }

    // prompt_hashes has an entry per LLM stage.
    expect(reloaded.prompt_hashes.screen).toBeTruthy();
    expect(reloaded.prompt_hashes.classify).toBeTruthy();
    expect(reloaded.prompt_hashes.synthesize).toBeTruthy();
    expect(reloaded.prompt_hashes.research_agenda).toBeTruthy();

    // timings has every step.
    expect(reloaded.timings.retrieve).toBeDefined();
    expect(reloaded.timings.screen).toBeDefined();
    expect(reloaded.timings.classify).toBeDefined();
    expect(reloaded.timings.matrix).toBeDefined();
    expect(reloaded.timings.synthesize).toBeDefined();
    expect(reloaded.timings.research_agenda).toBeDefined();

    // Round-trip fidelity of the rest of the provenance-bearing fields.
    expect(reloaded.taxonomy_version).toBe(taxonomy.version);
    expect(reloaded.model_id).toBe("fake-model-provenance");
    expect(reloaded.gaps).toHaveLength(3);
  });
});
