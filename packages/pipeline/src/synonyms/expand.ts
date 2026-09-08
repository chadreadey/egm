// Drug synonym expansion — EGM-7 (docs/01-architecture/retrieval-layer.md "Synonym expansion",
// docs/02-evaluation/failure-modes.md FM-1). Feeds PubMed query generation so a search for one
// name of a drug does not silently miss papers indexed only under a biosimilar's brand,
// suffixed generic, or development code.

import type { BiosimilarFixture } from "./purpleBook";
import { lookupFamily } from "./purpleBook";
import type { RxNormOptions } from "./rxnorm";
import { findRxcui, relatedNames } from "./rxnorm";

export interface DrugSynonyms {
  input: string;
  base: string;
  generics: string[];
  brands: string[];
  /** Subset of `generics` that carry an FDA-style biosimilar suffix (base excluded). */
  biosimilar_suffixed: string[];
  /** Development/company codes (e.g. "ABP 654"). Only ones we're confident of — never invented. */
  codes: string[];
}

export interface ExpandDrugOptions {
  /** RxNorm request options. Omit entirely to skip the RxNorm lookup (fixture-only expansion). */
  rxnorm?: RxNormOptions;
  fixture: BiosimilarFixture;
}

/**
 * Hand-curated development codes, keyed by base generic name. Small and deliberately
 * conservative: only codes that are a matter of public regulatory record (FDA approval
 * letters / BLA filings), never guessed. Extend cautiously.
 */
const DEV_CODES: Record<string, string[]> = {
  adalimumab: ["ABP 501"], // Amjevita (Amgen)
  ustekinumab: ["ABP 654"], // Wezlana (Amgen)
};

function norm(s: string): string {
  return s.trim().toLowerCase();
}

function dedupeCaseInsensitive(values: Iterable<string>): string[] {
  const seen = new Map<string, string>(); // lowercase -> first-seen casing
  for (const v of values) {
    const trimmed = v.trim();
    if (trimmed === "") continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.set(key, trimmed);
    }
  }
  return [...seen.values()];
}

export async function expandDrug(name: string, options: ExpandDrugOptions): Promise<DrugSynonyms> {
  const input = name.trim();
  const fixtureMatch = lookupFamily(options.fixture, input);

  const generics = new Set<string>(fixtureMatch?.generics ?? []);
  const brands = new Set<string>(fixtureMatch?.brands ?? []);

  // Fallback base when the fixture has no entry for this drug at all: best-effort strip of a
  // trailing FDA-style 4-letter suffix from the (lowercased) input itself.
  let base = fixtureMatch?.base ?? stripSuffix(norm(input));
  generics.add(base);

  if (options.rxnorm) {
    // Resolve the *ingredient* concept so `related.json` returns the whole family (all brands,
    // all suffixed-ingredient concepts) rather than just what's related to one specific brand.
    let rxcui = await findRxcui(base, options.rxnorm);
    if (rxcui === null) {
      // Base itself wasn't resolvable (e.g. fixture-less input) — try the raw input.
      rxcui = await findRxcui(input, options.rxnorm);
    }
    if (rxcui !== null) {
      const related = await relatedNames(rxcui, options.rxnorm);
      for (const b of related.brands) brands.add(b);
      for (const g of related.ingredients) generics.add(g.toLowerCase());
    }
  }

  const biosimilarSuffixed = [...generics].filter((g) => {
    const gl = g.toLowerCase();
    return gl !== base.toLowerCase() && gl.startsWith(`${base.toLowerCase()}-`);
  });

  const codes = DEV_CODES[base.toLowerCase()] ?? [];

  return {
    input,
    base,
    generics: dedupeCaseInsensitive(generics),
    brands: dedupeCaseInsensitive(brands),
    biosimilar_suffixed: dedupeCaseInsensitive(biosimilarSuffixed),
    codes: [...codes],
  };
}

function stripSuffix(generic: string): string {
  const m = /^(.+)-([a-z]{4})$/.exec(generic);
  return m?.[1] ?? generic;
}

/** Boolean PubMed OR-clause: every term quoted, deduped, base first. */
export function toPubMedClause(syn: DrugSynonyms): string {
  const rest = [
    ...syn.generics.filter((g) => g.toLowerCase() !== syn.base.toLowerCase()),
    ...syn.brands,
    ...syn.codes,
  ];
  const terms = dedupeCaseInsensitive([syn.base, ...rest]);
  return `(${terms.map((t) => `"${t}"`).join(" OR ")})`;
}
