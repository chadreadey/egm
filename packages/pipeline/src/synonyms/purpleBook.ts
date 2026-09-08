// Biosimilar family lookup (FDA Purple Book stand-in) — EGM-7.
//
// The FDA Purple Book (https://purplebooksearch.fda.gov/) publishes a downloadable database of
// every licensed biologic and its biosimilar/interchangeable relationships. This unit does NOT
// fetch it — that's a separate, larger integration (bulk download + refresh schedule). Instead
// we look up biosimilar families over the local pharmacist-curated fixture built by
// `fixtures/synonyms/extract.py` (see `biosimilar-names.json`).
//
// Refresh path, when the real Purple Book file is wired up later:
//   1. Download the "Purple Book Database" CSV/XLSX from
//      https://purplebooksearch.fda.gov/downloads (columns of interest: "Proprietary Name"
//      (brand), "Proper Name" (generic/nonproprietary name, carries the 4-letter biosimilar
//      suffix when applicable), "BLA Number", "Reference Product Proper Name" (the base
//      ingredient a biosimilar refers to)).
//   2. Replace `loadBiosimilarFixture`'s default source with a loader for that file, mapping
//      its columns onto the same `BiosimilarEntry` shape ({ brand, generic, base, suffix }) so
//      `lookupFamily` and `expandDrug` need no changes.
//   3. Keep this fixture as the offline fallback / test fixture even after that lands.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export interface BiosimilarEntry {
  brand: string;
  generic: string;
  base: string;
  suffix: string | null;
}

export interface BiosimilarFixture {
  source: string;
  extracted: string;
  entries: BiosimilarEntry[];
}

const DEFAULT_FIXTURE_PATH = fileURLToPath(
  new URL("../../fixtures/synonyms/biosimilar-names.json", import.meta.url),
);

/** Load the local biosimilar-family fixture from disk. Pass a path to load a different file
 * (e.g. a future real Purple Book export shaped into the same JSON). */
export function loadBiosimilarFixture(path: string = DEFAULT_FIXTURE_PATH): BiosimilarFixture {
  const raw = readFileSync(path, "utf-8");
  return JSON.parse(raw) as BiosimilarFixture;
}

export interface FamilyLookupResult {
  base: string;
  /** Every generic name (base + suffixed forms) sharing this base, per the fixture. */
  generics: string[];
  /** Every brand name sharing this base, per the fixture. */
  brands: string[];
}

function norm(s: string): string {
  return s.trim().toLowerCase();
}

/** Find the biosimilar family for an input that may be a brand, a base generic, or a suffixed
 * generic. Matching is case-insensitive. Returns null when the fixture has no matching entry. */
export function lookupFamily(fixture: BiosimilarFixture, name: string): FamilyLookupResult | null {
  const target = norm(name);

  const matched = fixture.entries.find(
    (e) => norm(e.brand) === target || norm(e.generic) === target || norm(e.base) === target,
  );
  if (!matched) {
    return null;
  }

  const family = fixture.entries.filter((e) => norm(e.base) === norm(matched.base));
  const generics = new Set<string>([matched.base, ...family.map((e) => e.generic)]);
  const brands = new Set<string>(family.map((e) => e.brand));

  return {
    base: matched.base,
    generics: [...generics],
    brands: [...brands],
  };
}
