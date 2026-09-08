import { describe, expect, it, vi } from "vitest";
import { createHttp } from "../http";
import { esearch, efetch, retrievePubmed, parseEfetchXml } from "../pubmed";
import { readFixture } from "./testUtils";

const config = { tool: "evidence-gap-mapper", email: "you@example.com" };

describe("pubmed retrieval", () => {
  it("esearch parses PMIDs and count from the fixture, and includes tool/email/User-Agent", async () => {
    const esearchFixture = await readFixture("esearch-ustekinumab.json");
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toContain("tool=evidence-gap-mapper");
      expect(url).toContain("email=you%40example.com");
      expect((init?.headers as Record<string, string>)?.["User-Agent"]).toContain("evidence-gap-mapper");
      return new Response(esearchFixture, { status: 200 });
    });
    const http = createHttp({ fetch: fetchMock });
    const result = await esearch("ustekinumab AND psoriatic arthritis", { http, config, retmax: 3 });
    expect(result.pmids).toEqual(["30000001", "30000002", "30000003"]);
    expect(result.count).toBe(23);
  });

  it("efetch parses the XML fixture into normalized Study records", async () => {
    const efetchFixture = await readFixture("efetch-ustekinumab.xml");
    const fetchMock = vi.fn(async () => new Response(efetchFixture, { status: 200 }));
    const http = createHttp({ fetch: fetchMock });
    const studies = await efetch(["30000001", "30000002", "30000003"], { http, config });

    expect(studies).toHaveLength(3);

    const [s1, s2, s3] = studies;
    expect(s1).toMatchObject({
      pmid: "30000001",
      title: "Ustekinumab for moderate-to-severe psoriatic arthritis: a randomized controlled trial.",
      year: 2021,
      doi: "10.1001/example.2021.0001",
      source: "pubmed",
      source_tier: "indexed",
      url: "https://pubmed.ncbi.nlm.nih.gov/30000001/",
      needs_review: false,
    });
    expect(s1?.abstract).toContain("BACKGROUND: Ustekinumab is an interleukin-12/23 inhibitor.");

    // No DOI in fixture for this article.
    expect(s2?.doi).toBeUndefined();
    expect(s2?.year).toBe(2022);

    // Year derived from MedlineDate fallback ("2020 Jan-Feb" -> 2020).
    expect(s3?.year).toBe(2020);
    expect(s3?.doi).toBe("10.1002/example.2020.0099");
  });

  it("parseEfetchXml returns an empty array for XML with no PubmedArticle blocks", () => {
    expect(parseEfetchXml("<PubmedArticleSet></PubmedArticleSet>")).toEqual([]);
  });

  it("retrievePubmed composes esearch + efetch into one call, reusing hit_count from esearch", async () => {
    const esearchFixture = await readFixture("esearch-ustekinumab.json");
    const efetchFixture = await readFixture("efetch-ustekinumab.xml");
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("esearch")) return new Response(esearchFixture, { status: 200 });
      return new Response(efetchFixture, { status: 200 });
    });
    const http = createHttp({ fetch: fetchMock });
    const result = await retrievePubmed("ustekinumab AND psoriatic arthritis", { http, config });
    expect(result.hit_count).toBe(23);
    expect(result.studies).toHaveLength(3);
  });
});
