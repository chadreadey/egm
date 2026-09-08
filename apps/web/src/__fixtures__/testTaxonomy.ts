import type { Taxonomy } from "@egm/shared";

/** Minimal 5-row / 2-column taxonomy for the "N rows for an N-row taxonomy" test. */
export const fiveRowTaxonomy: Taxonomy = {
  version: "test-v1",
  profile: "test",
  outcomes: [
    { code: "A", label: "Outcome A", definition: "Outcome A", applies_to: "all" },
    { code: "B", label: "Outcome B", definition: "Outcome B", applies_to: "all" },
    { code: "C", label: "Outcome C", definition: "Outcome C", applies_to: "all" },
    { code: "D", label: "Outcome D", definition: "Outcome D", applies_to: "all" },
    { code: "E", label: "Outcome E", definition: "Outcome E", applies_to: "all" },
  ],
  designs: [
    { code: "RCT", label: "Randomized controlled trial", definition: "RCT", primary_evidence: true },
    { code: "SLR", label: "Systematic review", definition: "SLR", primary_evidence: false },
  ],
  gap_rules: {
    primary_evidence_columns: ["RCT"],
    non_suppressing_columns: ["SLR"],
  },
};
