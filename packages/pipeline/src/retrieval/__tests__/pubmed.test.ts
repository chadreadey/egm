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

// EGM-37: ask for the cap up front, relevance-ordered, and fetch the id list in chunks NCBI is
// happy to serve over GET. Before this, esearch returned the 20 most recent PMIDs of a 214-hit
// query and the run never knew the other 194 existed.
describe("pubmed retrieval — cap and chunking", () => {
  function articleXml(pmid: string): string {
    return `<PubmedArticle><MedlineCitation><PMID>${pmid}</PMID><Article><ArticleTitle>Study ${pmid}</ArticleTitle></Article></MedlineCitation></PubmedArticle>`;
  }

  it("esearch asks for relevance order and the default cap, the E-utilities ceiling (ADR-031)", async () => {
    const esearchFixture = await readFixture("esearch-ustekinumab.json");
    const fetchMock = vi.fn(async (_url: string) => new Response(esearchFixture, { status: 200 }));
    const http = createHttp({ fetch: fetchMock });
    await esearch("ustekinumab", { http, config });
    const url = new URL(fetchMock.mock.calls[0]![0] as string);
    expect(url.searchParams.get("sort")).toBe("relevance");
    expect(url.searchParams.get("retmax")).toBe("10000");
  });

  it("esearch clamps retmax to E-utilities' 10,000 ceiling", async () => {
    const esearchFixture = await readFixture("esearch-ustekinumab.json");
    const fetchMock = vi.fn(async (_url: string) => new Response(esearchFixture, { status: 200 }));
    const http = createHttp({ fetch: fetchMock });
    await esearch("ustekinumab", { http, config, retmax: 50_000 });
    const url = new URL(fetchMock.mock.calls[0]![0] as string);
    expect(url.searchParams.get("retmax")).toBe("10000");
  });

  it("efetch splits 250 ids into requests of 100/100/50, in order, and concatenates the records", async () => {
    const ids = Array.from({ length: 250 }, (_, i) => String(40000000 + i));
    const fetchMock = vi.fn(async (url: string) => {
      const requested = new URL(url).searchParams.get("id")!.split(",");
      return new Response(`<PubmedArticleSet>${requested.map(articleXml).join("")}</PubmedArticleSet>`, { status: 200 });
    });
    const http = createHttp({ fetch: fetchMock });
    const studies = await efetch(ids, { http, config });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    const sizes = fetchMock.mock.calls.map(([url]) => new URL(url as string).searchParams.get("id")!.split(",").length);
    expect(sizes).toEqual([100, 100, 50]);
    expect(studies.map((s) => s.pmid)).toEqual(ids);
  });

  it("efetch takes one rate-limit token per chunk, not one per call", async () => {
    const ids = Array.from({ length: 150 }, (_, i) => String(40000000 + i));
    const fetchMock = vi.fn(async (url: string) => {
      const requested = new URL(url).searchParams.get("id")!.split(",");
      return new Response(`<PubmedArticleSet>${requested.map(articleXml).join("")}</PubmedArticleSet>`, { status: 200 });
    });
    const http = createHttp({ fetch: fetchMock });
    const rateLimit = { acquire: vi.fn(async () => {}) };
    await efetch(ids, { http, config, rateLimit });
    expect(rateLimit.acquire).toHaveBeenCalledTimes(2);
  });
});

// Found by the natalizumab verification run (2026-09-29): esearch counts NCBI Bookshelf
// documents and efetch returns them as <PubmedBookArticle>, which the parser skipped. Six of
// 208 matched records were lost that way, all of them HTA reports (CADTH pharmacoeconomic
// reviews, a NICE appraisal of the originator and its biosimilar) — economic and review
// evidence the map exists to find. Fixtures below are synthetic, modelled on that structure.
describe("pubmed retrieval — NCBI Bookshelf records", () => {
  const bookOnly = `<PubmedBookArticle><BookDocument><PMID Version="1">50000001</PMID>
    <ArticleIdList><ArticleId IdType="bookaccession">NBK000001</ArticleId></ArticleIdList>
    <Book><Publisher><PublisherName>Example HTA Agency</PublisherName></Publisher>
      <BookTitle book="ex1">Drugzumab (originator and biosimilar) for treating condition X</BookTitle>
      <PubDate><Year>2025</Year><Month>03</Month></PubDate></Book>
    <Language>eng</Language></BookDocument>
    <PubmedBookData><ArticleIdList><ArticleId IdType="pubmed">50000001</ArticleId></ArticleIdList></PubmedBookData></PubmedBookArticle>`;
  const chapter = `<PubmedBookArticle><BookDocument><PMID Version="1">50000002</PMID>
    <ArticleIdList><ArticleId IdType="bookaccession">NBK000002</ArticleId><ArticleId IdType="doi">10.9999/example.ch2</ArticleId></ArticleIdList>
    <Book><BookTitle book="ex2">Pharmacoeconomic Review Reports</BookTitle><PubDate><Year>2019</Year></PubDate></Book>
    <ArticleTitle book="ex2" part="ch2">Pharmacoeconomic Review Report: Drugzumab</ArticleTitle>
    <Abstract><AbstractText Label="OBJECTIVE">To review the manufacturer's cost-utility model.</AbstractText></Abstract>
    </BookDocument></PubmedBookArticle>`;
  const article = `<PubmedArticle><MedlineCitation><PMID>50000003</PMID><Article><ArticleTitle>A cohort study</ArticleTitle></Article></MedlineCitation></PubmedArticle>`;

  it("reads a Bookshelf document as a Study, titled by its BookTitle when it has no ArticleTitle", () => {
    const [study] = parseEfetchXml(`<PubmedArticleSet>${bookOnly}</PubmedArticleSet>`);
    expect(study).toMatchObject({
      pmid: "50000001",
      title: "Drugzumab (originator and biosimilar) for treating condition X",
      year: 2025,
      source: "pubmed",
      url: "https://pubmed.ncbi.nlm.nih.gov/50000001/",
    });
    expect(study?.abstract).toBeUndefined();
  });

  it("titles a Bookshelf chapter by its own ArticleTitle, and reads its abstract and DOI", () => {
    const [study] = parseEfetchXml(`<PubmedArticleSet>${chapter}</PubmedArticleSet>`);
    expect(study?.title).toBe("Pharmacoeconomic Review Report: Drugzumab");
    expect(study?.abstract).toBe("OBJECTIVE: To review the manufacturer's cost-utility model.");
    expect(study?.doi).toBe("10.9999/example.ch2");
    expect(study?.year).toBe(2019);
  });

  it("keeps the source's order when journal articles and Bookshelf documents are interleaved", () => {
    const studies = parseEfetchXml(`<PubmedArticleSet>${bookOnly}${article}${chapter}</PubmedArticleSet>`);
    expect(studies.map((s) => s.pmid)).toEqual(["50000001", "50000003", "50000002"]);
  });
});
