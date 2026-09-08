import { describe, expect, it, vi } from "vitest";
import { createHttp } from "../http";
import { retrieveCtgov } from "../ctgov";
import { readFixture } from "./testUtils";

describe("clinicaltrials.gov retrieval", () => {
  it("parses the v2 studies fixture into normalized Study records with recruitment status noted", async () => {
    const fixture = await readFixture("ctgov-ustekinumab.json");
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain("/api/v2/studies");
      expect(url).toContain("query.term=");
      return new Response(fixture, { status: 200 });
    });
    const http = createHttp({ fetch: fetchMock });
    const result = await retrieveCtgov("ustekinumab AND psoriatic arthritis", { http });

    expect(result.hit_count).toBe(2);
    expect(result.studies).toHaveLength(2);

    const [t1, t2] = result.studies;
    expect(t1).toMatchObject({
      nct_id: "NCT05000001",
      title: "Ustekinumab in Pediatric Psoriatic Arthritis (Open-Label Extension)",
      year: 2023,
      source: "clinicaltrials.gov",
      source_tier: "trials_registry",
      url: "https://clinicaltrials.gov/study/NCT05000001",
      needs_review: false,
    });
    expect(t1?.abstract).toBe("Recruitment status: RECRUITING");

    expect(t2).toMatchObject({
      nct_id: "NCT05000002",
      title: "A Study of Ustekinumab Biosimilar ABP 654 in Adults With Psoriatic Arthritis",
      year: 2020,
    });
    expect(t2?.abstract).toBe("Recruitment status: COMPLETED");
  });
});
