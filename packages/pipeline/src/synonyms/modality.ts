// Taxonomy subject per run (ADR-028; ADR-012 "Determining drug class per run is a new step").
// Replaces M1's hardcoded biosimilar subject, which rendered Immunogenicity and Switch-back for
// small molecules: a full row of false gaps by category error.
//
// Only evidence we already hold is used: the FDA-suffixed names synonym expansion found, and USAN
// naming stems. No per-drug table (ADR-025). Anything we cannot show stays unknown, and an unknown
// constraint suppresses its row (rowApplies), which is the safe direction: a missing row is
// visible in the UI (ProfileNotice), whereas a row of false gaps reads as a finding.

import type { RunSubject } from "@egm/shared";
import type { DrugSynonyms } from "./expand";

/** USAN stems that only biologics carry: monoclonal antibodies and receptor-fusion proteins. */
const BIOLOGIC_STEMS = ["mab", "cept"] as const;

/**
 * Two separate questions, answered from separate evidence:
 *   - Is it a biologic? An FDA-suffixed name in the family, or a USAN biologic stem. A suffix alone
 *     is NOT evidence of a biosimilar: since 2017 originators carry one too (risankizumab-rzaa).
 *   - Is there a substitutable alternative? A second distinct brand of the same biologic. Brands
 *     never count for a drug with no biologic signal: a small molecule's several brands (Nolvadex,
 *     Soltamox) say nothing about biosimilars, and the small-molecule profile is unauthored.
 */
export function resolveSubject(syn: DrugSynonyms): RunSubject {
  const base = syn.base.trim().toLowerCase();
  const stem = BIOLOGIC_STEMS.find((s) => base.endsWith(s));
  const suffixed = syn.biosimilar_suffixed;
  if (suffixed.length === 0 && stem === undefined) {
    return {
      basis: `no biologic signal for ${syn.base}; modality unknown, so modality- and substitution-specific rows are omitted`,
    };
  }
  const signal = suffixed.length > 0 ? `FDA-suffixed name ${suffixed[0]}` : `USAN biologic stem -${stem}`;
  const brands = [...new Set(syn.brands.map((b) => b.trim().toLowerCase()).filter((b) => b !== ""))];
  if (brands.length >= 2) {
    return {
      modality: "biosimilar",
      has_substitutable_alternative: true,
      basis: `${syn.base} is a biologic (${signal}) with ${brands.length} brands, so biosimilar alternatives exist`,
    };
  }
  return {
    modality: "biologic",
    basis: `${syn.base} is a biologic (${signal}) with ${brands.length} brand; no biosimilar alternative found`,
  };
}
