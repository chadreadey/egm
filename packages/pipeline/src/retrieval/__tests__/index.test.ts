import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHttp } from "../http";
import { createCache } from "../cache";
import { retrieve } from "../index";
import { readFixture } from "./testUtils";

const pubmedConfig = { tool: "evidence-gap-mapper", email: "you@example.com" };

describe("retrieve", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "egm-retrieve-test-"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("logs every executed query verbatim with hit_count and an ISO-8601 executed_at, and unions+dedupes candidates", async () => {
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
    const cache = createCache({ dir });

    const queries = [
      { source: "pubmed" as const, query_string: 'ustekinumab[tiab] AND "psoriatic arthritis"[mesh]' },
      { source: "clinicaltrials.gov" as const, query_string: "ustekinumab AND psoriatic arthritis" },
    ];

    const result = await retrieve({
      queries,
      http,
      cache,
      pubmedConfig,
      now: () => Date.parse("2026-09-07T12:00:00.000Z"),
    });

    expect(result.executed).toHaveLength(2);
    // EGM-37: provenance records what was fetched and under what ceiling, not only what matched.
    // The esearch fixture reports 23 matches and lists 3 ids, so it reads as a capped query.
    expect(result.executed[0]).toEqual({
      source: "pubmed",
      query_string: 'ustekinumab[tiab] AND "psoriatic arthritis"[mesh]',
      hit_count: 23,
      fetched_count: 3,
      cap: 10_000,
      executed_at: "2026-09-07T12:00:00.000Z",
    });
    expect(result.executed[1]).toEqual({
      source: "clinicaltrials.gov",
      query_string: "ustekinumab AND psoriatic arthritis",
      hit_count: 2,
      fetched_count: 2,
      cap: 10_000,
      executed_at: "2026-09-07T12:00:00.000Z",
    });

    // 3 pubmed studies + 2 ctgov studies, none of which collide on any dedup key.
    expect(result.candidates).toHaveLength(5);
  });

  it("skips the network entirely on a repeated identical query (cache hit)", async () => {
    const esearchFixture = await readFixture("esearch-ustekinumab.json");
    const efetchFixture = await readFixture("efetch-ustekinumab.xml");
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("esearch")) return new Response(esearchFixture, { status: 200 });
      return new Response(efetchFixture, { status: 200 });
    });
    const http = createHttp({ fetch: fetchMock });
    const cache = createCache({ dir });
    const queries = [{ source: "pubmed" as const, query_string: "ustekinumab" }];

    const first = await retrieve({ queries, http, cache, pubmedConfig });
    expect(fetchMock).toHaveBeenCalledTimes(2); // esearch + efetch

    const second = await retrieve({ queries, http, cache, pubmedConfig });
    expect(fetchMock).toHaveBeenCalledTimes(2); // unchanged: served entirely from cache
    expect(second.candidates).toEqual(first.candidates);
    expect(second.executed[0]?.hit_count).toBe(first.executed[0]?.hit_count);
  });

  it("passes a caller's cap through to provenance and to the sources", async () => {
    const esearchFixture = await readFixture("esearch-ustekinumab.json");
    const efetchFixture = await readFixture("efetch-ustekinumab.xml");
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("esearch")) return new Response(esearchFixture, { status: 200 });
      return new Response(efetchFixture, { status: 200 });
    });
    const http = createHttp({ fetch: fetchMock });
    const cache = createCache({ dir });
    const queries = [{ source: "pubmed" as const, query_string: "ustekinumab" }];

    const result = await retrieve({ queries, http, cache, pubmedConfig, cap: 50 });

    expect(result.executed[0]?.cap).toBe(50);
    const esearchUrl = new URL(fetchMock.mock.calls[0]![0] as string);
    expect(esearchUrl.searchParams.get("retmax")).toBe("50");
  });

  it("refetches a query whose cached entry predates the cap (no sort recorded), instead of serving the old 20", async () => {
    const esearchFixture = await readFixture("esearch-ustekinumab.json");
    const efetchFixture = await readFixture("efetch-ustekinumab.xml");
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("esearch")) return new Response(esearchFixture, { status: 200 });
      return new Response(efetchFixture, { status: 200 });
    });
    const http = createHttp({ fetch: fetchMock });
    // A pre-EGM-37 entry, written by hand in the shape the old cache produced.
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, "retrieval-cache.json"),
      JSON.stringify({
        "pubmed::ustekinumab": { hits: [], hit_count: 214, cached_at: new Date().toISOString() },
      }),
    );
    const cache = createCache({ dir });
    const queries = [{ source: "pubmed" as const, query_string: "ustekinumab" }];

    const result = await retrieve({ queries, http, cache, pubmedConfig });

    expect(fetchMock).toHaveBeenCalledTimes(2); // esearch + efetch: the stale entry was not served
    expect(result.executed[0]?.hit_count).toBe(23);
  });
});
