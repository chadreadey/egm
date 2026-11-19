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

describe("dedupe at the E-utilities cap (ADR-031 scale)", () => {
  const WORDS = "randomised trial cohort registry switching biosimilar originator infliximab adalimumab persistence adherence outcomes safety immunogenicity pharmacokinetics real world retrospective prospective multicentre single centre paediatric adult patients psoriasis crohn colitis arthritis cost effectiveness budget impact claims analysis maintenance induction week year follow up remission response".split(" ");
  /** Deterministic pseudo-random titles: varied length and wording, like a real result set. */
  function titles(n: number): string[] {
    // mulberry32: a 32-bit generator that stays exact in JS doubles (a naive LCG overflows
    // 2^53 and starts repeating, which produced thousands of identical titles).
    let seed = 12345 >>> 0;
    const rnd = () => {
      seed = (seed + 0x6d2b79f5) >>> 0;
      let z = seed;
      z = Math.imul(z ^ (z >>> 15), z | 1);
      z ^= z + Math.imul(z ^ (z >>> 7), z | 61);
      return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
    };
    return Array.from({ length: n }, () => {
      const len = 6 + Math.floor(rnd() * 9);
      return Array.from({ length: len }, () => WORDS[Math.floor(rnd() * WORDS.length)]).join(" ");
    });
  }
  function study(i: number, title: string, year: number | undefined): Study {
    return { id: `s${i}`, pmid: String(30000000 + i), title, year, source: "pubmed", source_tier: "indexed", needs_review: false } as Study;
  }
  /** A copy with no identifier, so only the title rule can link it. */
  function withoutPmid(s: Study, patch: Partial<Study>): Study {
    const { pmid: _pmid, ...rest } = s;
    return { ...rest, ...patch } as Study;
  }
  /** The pre-ADR-032 rule, all pairs, unbounded edit distance: the reference the fast path must match. */
  function referenceDuplicateCount(studies: Study[]): number {
    let dups = 0;
    for (let i = 0; i < studies.length; i += 1) {
      for (let j = i + 1; j < studies.length; j += 1) {
        const a = studies[i] as Study;
        const b = studies[j] as Study;
        const years = a.year === undefined || b.year === undefined || a.year === b.year;
        if (titleSimilarity(a.title, b.title) > 0.9 && years) dups += 1;
      }
    }
    return dups;
  }

  it("keeps the fuzzy-title rule: a near-identical same-year title still collapses, a different one does not", () => {
    const a = study(1, "Ustekinumab as induction and maintenance therapy for Crohn's disease", 2016);
    const b = withoutPmid(study(2, "Ustekinumab as induction and maintenance therapy for Crohn's disease.", 2016), {});
    expect(dedupe([a, b])).toHaveLength(1);
    const c = withoutPmid(study(3, "A completely different observational cohort of drug Y in colitis", 2016), {});
    expect(dedupe([a, c])).toHaveLength(2);
    const d = { ...b, year: 2019 } as Study; // same title, different year, both indexed: distinct
    expect(dedupe([a, d])).toHaveLength(2);
  });

  it("matches the all-pairs reference on varied titles, including planted near-duplicates and year-less records", () => {
    const base = titles(400);
    const studies = base.map((title, i) => study(i, title, i % 7 === 0 ? undefined : 2010 + (i % 12)));
    // Plant near-duplicates: tiny edits, same year, no shared identifier.
    for (let k = 0; k < 20; k += 1) {
      const src = studies[k * 15] as Study;
      studies.push(withoutPmid(src, { id: `dup${k}`, title: `${src.title}s` }));
    }
    const out = dedupe(studies);
    expect(studies.length - out.length).toBe(referenceDuplicateCount(studies));
    expect(studies.length - out.length).toBeGreaterThanOrEqual(20);
  });

  it("dedupes 6,000 varied candidates well inside the API healthcheck window", () => {
    const studies = titles(6000).map((title, i) => study(i, title, 2008 + (i % 18)));
    const start = Date.now();
    const out = dedupe(studies);
    const ms = Date.now() - start;
    expect(out.length).toBeGreaterThan(5900);
    // The unbounded all-pairs version blocked the event loop for minutes at this size; Railway's
    // healthcheck timeout is 30 s. Generous bound so slow CI runners don't flake.
    expect(ms).toBeLessThan(5_000);
  });
});
