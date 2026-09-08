import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { expandDrug, toPubMedClause } from "./expand";
import { loadBiosimilarFixture } from "./purpleBook";

function fixtureFile(name: string): string {
  return readFileSync(fileURLToPath(new URL(`../../fixtures/synonyms/${name}`, import.meta.url)), "utf-8");
}

const RXCUI_JSON = fixtureFile("rxnorm-rxcui-ustekinumab.json");
const RELATED_JSON = fixtureFile("rxnorm-related-ustekinumab.json");

const fixture = loadBiosimilarFixture();

/** Injectable fetch that answers RxNorm's two endpoints from the recorded-shape fixtures. */
function ustekinumabRxnormFetch() {
  return async (url: string) => {
    if (url.includes("/rxcui.json")) {
      return new Response(RXCUI_JSON, { status: 200 });
    }
    if (url.includes("/related.json")) {
      return new Response(RELATED_JSON, { status: 200 });
    }
    throw new Error(`unexpected RxNorm URL in test: ${url}`);
  };
}

describe("expandDrug — EGM-7 acceptance", () => {
  it('expanding "ustekinumab" includes Stelara, Wezlana, ustekinumab-auub, and ABP 654', async () => {
    const syn = await expandDrug("ustekinumab", {
      fixture,
      rxnorm: { fetch: ustekinumabRxnormFetch() },
    });

    expect(syn.base).toBe("ustekinumab");
    expect(syn.brands).toEqual(expect.arrayContaining(["Stelara", "Wezlana"]));
    expect(syn.generics).toEqual(expect.arrayContaining(["ustekinumab-auub"]));
    expect(syn.biosimilar_suffixed).toEqual(expect.arrayContaining(["ustekinumab-auub"]));
    expect(syn.codes).toEqual(expect.arrayContaining(["ABP 654"]));
  });

  it('expanding "ustekinumab" also carries the fixture-curated biosimilars (fixture-only, no RxNorm)', async () => {
    const syn = await expandDrug("ustekinumab", { fixture });

    expect(syn.brands).toEqual(expect.arrayContaining(["Stelara", "Pyzchiva", "Steqeyma", "Yesintek"]));
    expect(syn.generics).toEqual(
      expect.arrayContaining(["ustekinumab", "ustekinumab-ttwe", "ustekinumab-stba", "ustekinumab-kfca"]),
    );
    // ABP 654 comes from the hand-curated code map, independent of RxNorm being called.
    expect(syn.codes).toEqual(["ABP 654"]);
  });
});

describe("expandDrug — adalimumab family (fixture-only)", () => {
  it("includes every adalimumab suffixed generic present in the fixture", async () => {
    const adalimumabGenericsInFixture = fixture.entries
      .filter((e) => e.base === "adalimumab")
      .map((e) => e.generic);
    expect(adalimumabGenericsInFixture.length).toBeGreaterThan(1); // sanity: fixture actually has this family

    const syn = await expandDrug("adalimumab", { fixture });

    expect(syn.base).toBe("adalimumab");
    for (const generic of adalimumabGenericsInFixture) {
      expect(syn.generics).toContain(generic);
    }
  });
});

describe("expandDrug — input resolution", () => {
  it('resolves a brand input ("Humira") to base "adalimumab"', async () => {
    const syn = await expandDrug("Humira", { fixture });
    expect(syn.input).toBe("Humira");
    expect(syn.base).toBe("adalimumab");
    expect(syn.generics).toContain("adalimumab");
  });

  it('resolves a suffixed generic input ("adalimumab-atto") to the same family as the base', async () => {
    const syn = await expandDrug("adalimumab-atto", { fixture });
    expect(syn.base).toBe("adalimumab");
    expect(syn.brands).toEqual(expect.arrayContaining(["Humira", "Amjevita"]));
  });
});

describe("toPubMedClause", () => {
  it("quotes every term, dedupes, and puts the base first", async () => {
    const syn = await expandDrug("ustekinumab", {
      fixture,
      rxnorm: { fetch: ustekinumabRxnormFetch() },
    });

    const clause = toPubMedClause(syn);

    expect(clause.startsWith('("ustekinumab" OR')).toBe(true);
    expect(clause.endsWith(")")).toBe(true);

    // Every term inside is quoted.
    const inner = clause.slice(1, -1);
    const terms = inner.split(" OR ");
    for (const term of terms) {
      expect(term.startsWith('"')).toBe(true);
      expect(term.endsWith('"')).toBe(true);
    }

    // No duplicates, case-insensitively.
    const lower = terms.map((t) => t.toLowerCase());
    expect(new Set(lower).size).toBe(lower.length);

    expect(clause).toContain('"Stelara"');
    expect(clause).toContain('"Wezlana"');
    expect(clause).toContain('"ustekinumab-auub"');
    expect(clause).toContain('"ABP 654"');
  });

  it("never produces a duplicate term even when brand/generic overlap case-insensitively", async () => {
    const syn = await expandDrug("Humira", { fixture });
    const clause = toPubMedClause(syn);
    const terms = clause.slice(1, -1).split(" OR ").map((t) => t.toLowerCase());
    expect(new Set(terms).size).toBe(terms.length);
  });
});
