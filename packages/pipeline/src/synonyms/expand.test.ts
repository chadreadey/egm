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
  it('expanding "ustekinumab" includes Stelara, Wezlana, and ustekinumab-auub', async () => {
    const syn = await expandDrug("ustekinumab", {
      fixture,
      rxnorm: { fetch: ustekinumabRxnormFetch() },
    });

    expect(syn.base).toBe("ustekinumab");
    expect(syn.brands).toEqual(expect.arrayContaining(["Stelara", "Wezlana"]));
    expect(syn.generics).toEqual(expect.arrayContaining(["ustekinumab-auub"]));
    expect(syn.biosimilar_suffixed).toEqual(expect.arrayContaining(["ustekinumab-auub"]));
  });

  it('expanding "ustekinumab" also carries the fixture-curated biosimilars (fixture-only, no RxNorm)', async () => {
    const syn = await expandDrug("ustekinumab", { fixture });

    expect(syn.brands).toEqual(expect.arrayContaining(["Stelara", "Pyzchiva", "Steqeyma", "Yesintek"]));
    expect(syn.generics).toEqual(
      expect.arrayContaining(["ustekinumab", "ustekinumab-ttwe", "ustekinumab-stba", "ustekinumab-kfca"]),
    );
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

describe("expandDrug — every family is treated alike (fixture-only)", () => {
  it("expands each family to exactly the names its fixture rows hold, nothing hand-added", async () => {
    const lower = (s: string) => s.toLowerCase();
    const unexpected: Array<{ base: string; extra: string[]; missing: string[] }> = [];

    for (const base of new Set(fixture.entries.map((e) => e.base))) {
      const family = fixture.entries.filter((e) => e.base === base);
      const held = new Set([base, ...family.map((e) => e.generic), ...family.map((e) => e.brand)].map(lower));

      const clause = toPubMedClause(await expandDrug(base, { fixture }));
      const terms = clause.slice(1, -1).split(" OR ").map((t) => lower(t.slice(1, -1)));

      const extra = terms.filter((t) => !held.has(t));
      const missing = [...held].filter((h) => !terms.includes(h));
      if (extra.length > 0 || missing.length > 0) unexpected.push({ base, extra, missing });
    }

    expect(unexpected).toEqual([]);
  });
});

describe("expandDrug — fixture generic spellings (fixture-only)", () => {
  // A brand whose fixture row carried a misspelled generic built its PubMed clause from the
  // misspelling, so the clause never contained the real generic and found 1-4% of the records.
  it.each([
    ["Dupixent", "dupilumab", "dupilbumab"],
    ["Repatha", "evolocumab", "evolovumab"],
    ["Cyramza", "ramucirumab", "ramucircumab"],
    ["Emgality", "galcanezumab", "glacanezumab"],
  ])('brand "%s" yields a clause with "%s", not "%s"', async (brand, generic, misspelling) => {
    const clause = toPubMedClause(await expandDrug(brand, { fixture }));

    expect(clause).toContain(`"${generic}"`);
    expect(clause).toContain(`"${brand}"`);
    expect(clause).not.toContain(misspelling);
  });

  it('the correctly spelled generic "dupilumab" finds its brand', async () => {
    const syn = await expandDrug("dupilumab", { fixture });
    expect(syn.brands).toContain("Dupixent");
  });

  it("a misspelled row joins the correctly spelled family already in the fixture", async () => {
    // "eptinzumab-jjmr" and "eptinezumab" were two families for the one drug.
    const syn = await expandDrug("eptinezumab", { fixture });
    expect(syn.brands).toEqual(["Vyepti"]);
    expect(syn.generics).toEqual(expect.arrayContaining(["eptinezumab", "eptinezumab-jjmr"]));
    expect(syn.biosimilar_suffixed).toEqual(["eptinezumab-jjmr"]);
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
  });

  it("never produces a duplicate term even when brand/generic overlap case-insensitively", async () => {
    const syn = await expandDrug("Humira", { fixture });
    const clause = toPubMedClause(syn);
    const terms = clause.slice(1, -1).split(" OR ").map((t) => t.toLowerCase());
    expect(new Set(terms).size).toBe(terms.length);
  });
});
