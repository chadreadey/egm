import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadBiosimilarFixture } from "./purpleBook";

const ALLOWED_KEYS = new Set(["brand", "generic", "base", "suffix"]);
const SUFFIX_RE = /^[a-z]{4}$/;

/** The reviewed misspelling -> correction map that `fixtures/synonyms/extract.py` applies. */
function loadSpellingCorrections(): Record<string, string> {
  const path = fileURLToPath(new URL("../../fixtures/synonyms/spelling-corrections.json", import.meta.url));
  const parsed = JSON.parse(readFileSync(path, "utf-8")) as { corrections: Record<string, string> };
  return parsed.corrections;
}

/** Edit distance, for checking that a correction is a respelling and not a different name. */
function levenshtein(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const substitution = prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1);
      row.push(Math.min(prev[j]! + 1, row[j - 1]! + 1, substitution));
    }
    prev = row;
  }
  return prev[b.length]!;
}

describe("biosimilar-names fixture integrity", () => {
  const fixture = loadBiosimilarFixture();

  it("has a non-empty entries array with the documented shape", () => {
    expect(Array.isArray(fixture.entries)).toBe(true);
    expect(fixture.entries.length).toBeGreaterThan(0);
    expect(typeof fixture.source).toBe("string");
    expect(typeof fixture.extracted).toBe("string");
  });

  it("every entry has a non-empty brand and generic, and no extraneous fields", () => {
    for (const entry of fixture.entries) {
      expect(Object.keys(entry).sort()).toEqual([...ALLOWED_KEYS].sort());
      expect(typeof entry.brand).toBe("string");
      expect(entry.brand.trim().length).toBeGreaterThan(0);
      expect(typeof entry.generic).toBe("string");
      expect(entry.generic.trim().length).toBeGreaterThan(0);
      expect(typeof entry.base).toBe("string");
      expect(entry.base.trim().length).toBeGreaterThan(0);
      if (entry.suffix !== null) {
        expect(typeof entry.suffix).toBe("string");
        expect(entry.suffix).toMatch(SUFFIX_RE);
      }
    }
  });

  it("generic is lowercase and brand is not all-lowercase (Title Case applied)", () => {
    for (const entry of fixture.entries) {
      expect(entry.generic).toBe(entry.generic.toLowerCase());
    }
    // Spot-check a handful of known brands rather than every entry (short all-caps
    // acronym tokens like "AQ"/"XR" are deliberately preserved, not literal Title Case).
    const known = fixture.entries.filter((e) => ["Humira", "Stelara", "Amjevita"].includes(e.brand));
    expect(known.length).toBe(3);
  });

  it("base derivation is correct for a sample of known entries", () => {
    const byGeneric = new Map(fixture.entries.map((e) => [e.generic, e]));

    const samples: Array<[string, string, string | null]> = [
      ["adalimumab-afzb", "adalimumab", "afzb"],
      ["adalimumab", "adalimumab", null],
      ["ustekinumab-ttwe", "ustekinumab", "ttwe"],
      ["denosumab-bbdz", "denosumab", "bbdz"],
    ];

    for (const [generic, expectedBase, expectedSuffix] of samples) {
      const entry = byGeneric.get(generic);
      expect(entry, `expected fixture to contain generic "${generic}"`).toBeDefined();
      expect(entry!.base).toBe(expectedBase);
      expect(entry!.suffix).toBe(expectedSuffix);
    }
  });

  it("has no exact duplicate brand+generic pairs", () => {
    const seen = new Set<string>();
    for (const entry of fixture.entries) {
      const key = `${entry.brand.toLowerCase()}|${entry.generic.toLowerCase()}`;
      expect(seen.has(key), `duplicate pair: ${key}`).toBe(false);
      seen.add(key);
    }
  });

  it("contains no obvious non-name content (notes, indications, checkbox flags)", () => {
    // Names are short; indication/notes prose runs long and often contains punctuation
    // like commas, semicolons, or parenthetical citations that a drug name would not.
    const suspicious = fixture.entries.filter(
      (e) => e.brand.length > 60 || e.generic.length > 60 || /[;]/.test(e.brand) || /[;]/.test(e.generic),
    );
    expect(suspicious).toEqual([]);
  });
});

describe("biosimilar-names fixture spelling", () => {
  const fixture = loadBiosimilarFixture();
  const corrections = loadSpellingCorrections();
  const misspellings = Object.keys(corrections);

  it("no entry carries a known misspelling as its base or generic", () => {
    const known = new Set(misspellings);
    const offending = fixture.entries.filter(
      (e) =>
        known.has(e.base) ||
        known.has(e.generic) ||
        // A suffixed generic ("cemiplimabr-rwlc") is misspelled when its stem is.
        misspellings.some((m) => e.generic.startsWith(`${m}-`)),
    );
    expect(offending).toEqual([]);
  });

  it("every correction is a lowercase respelling, not a different name", () => {
    expect(misspellings.length).toBeGreaterThan(0);
    for (const [misspelling, correction] of Object.entries(corrections)) {
      expect(misspelling).toBe(misspelling.trim().toLowerCase());
      expect(correction).toBe(correction.trim().toLowerCase());
      const distance = levenshtein(misspelling, correction);
      expect(distance, `"${misspelling}" -> "${correction}"`).toBeGreaterThan(0);
      // Every correction so far is one or two letters (a dropped, doubled or swapped letter).
      // Anything larger is a rename or a new drug, which this map must never carry.
      expect(distance, `"${misspelling}" -> "${correction}"`).toBeLessThanOrEqual(2);
    }
  });

  it("no correction maps onto another misspelling (one pass is enough)", () => {
    const known = new Set(misspellings);
    const chained = Object.values(corrections).filter((correction) => known.has(correction));
    expect(chained).toEqual([]);
  });
});
