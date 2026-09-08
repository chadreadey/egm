import { describe, expect, it } from "vitest";
import type { Study } from "@egm/shared";
import { dedupe, normalizeDoi, normalizeTitle, titleSimilarity } from "../dedup";
import { readJsonFixture } from "./testUtils";

describe("normalizeDoi", () => {
  it("lowercases and strips the doi.org URL prefix", () => {
    expect(normalizeDoi("https://doi.org/10.1000/ABC")).toBe("10.1000/abc");
    expect(normalizeDoi("10.1000/ABC")).toBe("10.1000/abc");
    expect(normalizeDoi(undefined)).toBeUndefined();
  });
});

describe("normalizeTitle / titleSimilarity", () => {
  it("strips punctuation/whitespace and lowercases", () => {
    expect(normalizeTitle("Efficacy of Drug X for Disease Z.")).toBe("efficacyofdrugxfordiseasez");
  });

  it("scores near-identical titles above 0.9", () => {
    expect(titleSimilarity("Efficacy of Drug X for Disease Z", "Efficacy of Drug X for Disease Z.")).toBeGreaterThan(
      0.9,
    );
  });
});

describe("dedupe", () => {
  it("collapses the 6 known duplicate pairs in the fixture and links grey->indexed via supersedes", async () => {
    const { studies } = await readJsonFixture<{ studies: Study[] }>("dedup-fixture.json");
    expect(studies).toHaveLength(16);

    const result = dedupe(studies);

    // 6 pairs collapse to 1 each (removing 6 records); the grey/indexed pair (E) keeps
    // both records, so overall count drops from 16 to 10.
    expect(result).toHaveLength(10);

    const byId = new Map(result.map((s) => [s.id, s]));

    // PMID dup (A): only one of A1/A2 survives.
    expect([byId.has("A1"), byId.has("A2")].filter(Boolean)).toHaveLength(1);

    // DOI dup (B): B1 has more identifiers (pmid+doi) so it wins over B2.
    expect(byId.has("B1")).toBe(true);
    expect(byId.has("B2")).toBe(false);

    // NCT dup (C): only one survives.
    expect([byId.has("C1"), byId.has("C2")].filter(Boolean)).toHaveLength(1);

    // Fuzzy title+year dup (D): only one survives.
    expect([byId.has("D1"), byId.has("D2")].filter(Boolean)).toHaveLength(1);

    // Grey (E2) supersedes indexed (E1); both are kept, counted once in the matrix.
    expect(byId.has("E1")).toBe(true);
    expect(byId.has("E2")).toBe(true);
    expect(byId.get("E2")?.supersedes).toBe("E1");
    expect(byId.get("E1")?.supersedes).toBeUndefined();

    // Identifier-count tie-break (F): F1 (pmid+doi) beats F2 (no identifiers).
    expect(byId.has("F1")).toBe(true);
    expect(byId.has("F2")).toBe(false);

    // NCT dup (H): only one survives.
    expect([byId.has("H1"), byId.has("H2")].filter(Boolean)).toHaveLength(1);

    // Unrelated studies are untouched.
    expect(byId.has("G1")).toBe(true);
    expect(byId.has("G2")).toBe(true);
  });

  it("links a conference abstract to the full paper published the following year (±1 only across grey/indexed)", () => {
    const abstract: Study = { id: "g1", title: "Persistence After Non-Medical Switching in Crohn's Disease", year: 2022,
      source: "ecco", source_tier: "grey", needs_review: false };
    const paper: Study = { id: "p1", pmid: "99990001", title: "Persistence after non-medical switching in Crohn's disease", year: 2023,
      source: "pubmed", source_tier: "indexed", needs_review: false };
    // Two INDEXED papers a year apart with the same title are different papers — must not link.
    const otherPaper: Study = { id: "p2", pmid: "99990002", title: "Persistence after non-medical switching in Crohn's disease", year: 2021,
      source: "pubmed", source_tier: "indexed", needs_review: false };
    const out = dedupe([abstract, paper, otherPaper]);
    const byId = new Map(out.map((s) => [s.id, s]));
    expect(out).toHaveLength(3); // nothing collapsed — p1 and p2 are distinct papers
    expect(byId.get("g1")?.supersedes).toBe("p1");
    expect(byId.get("p2")?.supersedes).toBeUndefined();
    expect(byId.get("p1")?.supersedes).toBeUndefined();
  });

  it("is a no-op on studies with nothing in common", () => {
    const a: Study = {
      id: "x",
      title: "A totally unrelated title about oncology",
      year: 2001,
      source: "pubmed",
      source_tier: "indexed",
      needs_review: false,
    };
    const b: Study = {
      id: "y",
      title: "Something else entirely regarding cardiology",
      year: 2010,
      source: "pubmed",
      source_tier: "indexed",
      needs_review: false,
    };
    expect(dedupe([a, b])).toHaveLength(2);
  });

  it("handles an empty input", () => {
    expect(dedupe([])).toEqual([]);
  });
});
