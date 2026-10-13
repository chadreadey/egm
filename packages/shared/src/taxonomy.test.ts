import { describe, expect, it } from "vitest";
import {
  applicableOutcomes,
  isPrimaryEvidence,
  isValidDesign,
  isValidOutcome,
  loadTaxonomy,
  rowApplies,
  synthesisColumns,
  TaxonomyValidationError,
} from "./taxonomy";
import type { TaxonomyOutcome } from "./types";
import {
  BIOLOGIC_SUBJECT,
  rawTaxonomyV1,
  rawTaxonomyVTest,
  SMALL_MOLECULE_SUBJECT,
  taxonomyV1,
  taxonomyVTest,
} from "./__fixtures__/helpers";

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Mutable view of a raw taxonomy document, for building deliberately broken files. */
type RawDoc = {
  outcomes: Array<Record<string, unknown>>;
  designs: Array<Record<string, unknown>>;
  gap_rules: { primary_evidence_columns: string[]; non_suppressing_columns: string[] };
};

function brokenV1(mutate: (doc: RawDoc) => void): unknown {
  const doc = clone(rawTaxonomyV1()) as RawDoc;
  mutate(doc);
  return doc;
}

function issuesOf(json: unknown): string[] {
  try {
    loadTaxonomy(json);
  } catch (err) {
    expect(err).toBeInstanceOf(TaxonomyValidationError);
    return (err as TaxonomyValidationError).issues;
  }
  throw new Error("expected loadTaxonomy to throw");
}

describe("loadTaxonomy", () => {
  it("loads the real shipped v1 file", () => {
    const taxonomy = taxonomyV1();
    expect(taxonomy.version).toBe("v1");
    expect(taxonomy.profile).toBe("biologics");
    expect(taxonomy.outcomes.map((o) => o.code)).toEqual([
      "EFF",
      "PER",
      "SWB",
      "SAF",
      "IMM",
      "HCRU",
      "COST",
      "PRO",
    ]);
    expect(taxonomy.designs.map((d) => d.code)).toEqual(["RCT", "COH", "CLM", "XS", "SLR", "ECON"]);
    expect(taxonomy.gap_rules.primary_evidence_columns).toEqual(["RCT", "COH", "CLM", "XS"]);
  });

  it("loads a structurally different taxonomy with no v1 codes in it", () => {
    const taxonomy = taxonomyVTest();
    expect(taxonomy.version).toBe("vTEST");
    expect(taxonomy.outcomes).toHaveLength(5);
    expect(taxonomy.designs).toHaveLength(4);
    expect(taxonomy.gap_rules.primary_evidence_columns).toEqual(["TRIAL", "OBS"]);
  });

  it("ignores unknown authoring keys rather than rejecting the file", () => {
    // v1 really does carry `rationale`, `special_status`, `facets`, `notes`, ...
    expect(() => loadTaxonomy(rawTaxonomyV1())).not.toThrow();
    expect(() => loadTaxonomy(rawTaxonomyVTest())).not.toThrow();
  });

  it("rejects a duplicate outcome code and names it", () => {
    const issues = issuesOf(
      brokenV1((doc) => {
        doc.outcomes.push(clone(doc.outcomes[0]!));
      }),
    );
    expect(issues.join("\n")).toContain('duplicate outcome code "EFF"');
  });

  it("rejects a duplicate design code and names it", () => {
    const issues = issuesOf(
      brokenV1((doc) => {
        doc.designs.push(clone(doc.designs[2]!));
      }),
    );
    expect(issues.join("\n")).toContain('duplicate design code "CLM"');
  });

  it("rejects an empty definition and names the offending entry", () => {
    const issues = issuesOf(
      brokenV1((doc) => {
        doc.outcomes[4]!["definition"] = "   ";
      }),
    );
    expect(issues.join("\n")).toContain("outcomes[4] (IMM)");
    expect(issues.join("\n")).toContain("definition must be a non-empty string");
  });

  it("rejects an unknown design code in gap_rules and names it", () => {
    const issues = issuesOf(
      brokenV1((doc) => {
        doc.gap_rules.primary_evidence_columns.push("QUAL");
      }),
    );
    expect(issues.join("\n")).toContain('gap_rules.primary_evidence_columns[4]: unknown design code "QUAL"');
  });

  it("rejects a per-design primary_evidence flag that disagrees with gap_rules (ruling 1)", () => {
    const issues = issuesOf(
      brokenV1((doc) => {
        // SLR is non-suppressing in gap_rules; flipping its flag must be caught.
        doc.designs[4]!["primary_evidence"] = true;
      }),
    );
    expect(issues.join("\n")).toContain("designs[4] (SLR)");
    expect(issues.join("\n")).toContain("disagrees with gap_rules.primary_evidence_columns");
  });

  it("rejects a payer_relevant column that is not primary evidence (ruling 2)", () => {
    const issues = issuesOf(
      brokenV1((doc) => {
        doc.designs[5]!["payer_relevant"] = true; // ECON
      }),
    );
    expect(issues.join("\n")).toContain("designs[5] (ECON)");
    expect(issues.join("\n")).toContain("payer_relevant requires membership in gap_rules.primary_evidence_columns");
  });

  it("rejects an unknown design code in non_suppressing_columns", () => {
    const issues = issuesOf(
      brokenV1((doc) => {
        doc.gap_rules.non_suppressing_columns = ["SLR", "NOPE"];
      }),
    );
    expect(issues.join("\n")).toContain('non_suppressing_columns[1]: unknown design code "NOPE"');
  });

  it("rejects a design missing a required field and names the entry", () => {
    const issues = issuesOf(
      brokenV1((doc) => {
        delete doc.designs[2]!["primary_evidence"];
      }),
    );
    expect(issues.join("\n")).toContain("designs[2] (CLM)");
  });

  it("rejects an outcome missing applies_to and names the entry", () => {
    const issues = issuesOf(
      brokenV1((doc) => {
        delete doc.outcomes[1]!["applies_to"];
      }),
    );
    expect(issues.join("\n")).toContain("outcomes[1] (PER)");
  });

  it("rejects a mutually_exclusive_with pointing at a row that does not exist", () => {
    const issues = issuesOf(
      brokenV1((doc) => {
        doc.outcomes[3]!["mutually_exclusive_with"] = "GHOST";
      }),
    );
    expect(issues.join("\n")).toContain('outcomes[3] (SAF): mutually_exclusive_with references unknown outcome code "GHOST"');
  });

  it("reports every problem at once, not just the first", () => {
    const issues = issuesOf(
      brokenV1((doc) => {
        doc.outcomes[0]!["definition"] = "";
        doc.designs[0]!["label"] = "";
      }),
    );
    expect(issues.length).toBeGreaterThanOrEqual(2);
  });

  it("rejects a non-object document", () => {
    expect(() => loadTaxonomy(null)).toThrow(TaxonomyValidationError);
    expect(() => loadTaxonomy("taxonomy")).toThrow(TaxonomyValidationError);
  });
});

describe("rowApplies", () => {
  const outcome = (applies_to: TaxonomyOutcome["applies_to"]): TaxonomyOutcome => ({
    code: "X",
    label: "X",
    definition: "d",
    applies_to,
  });

  it('treats "all" as universally applicable', () => {
    expect(rowApplies(outcome("all"), {})).toBe(true);
    expect(rowApplies(outcome("all"), SMALL_MOLECULE_SUBJECT)).toBe(true);
  });

  it("matches a modality constraint against the subject's modality", () => {
    const imm = taxonomyV1().outcomes.find((o) => o.code === "IMM")!;
    expect(rowApplies(imm, BIOLOGIC_SUBJECT)).toBe(true);
    expect(rowApplies(imm, { modality: "biologic" })).toBe(true);
    expect(rowApplies(imm, SMALL_MOLECULE_SUBJECT)).toBe(false);
  });

  it("does not guess: an unspecified subject property against a specified constraint is false", () => {
    const imm = taxonomyV1().outcomes.find((o) => o.code === "IMM")!;
    expect(rowApplies(imm, {})).toBe(false);
    expect(rowApplies(imm, { has_substitutable_alternative: true })).toBe(false);

    const swb = taxonomyV1().outcomes.find((o) => o.code === "SWB")!;
    expect(rowApplies(swb, {})).toBe(false);
    expect(rowApplies(swb, { modality: "biosimilar" })).toBe(false);
    expect(rowApplies(swb, { has_substitutable_alternative: true })).toBe(true);
    expect(rowApplies(swb, { has_substitutable_alternative: false })).toBe(false);
  });

  it("requires every specified constraint to hold", () => {
    const both = outcome({ modality: ["biologic"], has_substitutable_alternative: true });
    expect(rowApplies(both, { modality: "biologic", has_substitutable_alternative: true })).toBe(true);
    expect(rowApplies(both, { modality: "biologic", has_substitutable_alternative: false })).toBe(false);
    expect(rowApplies(both, { modality: "small_molecule", has_substitutable_alternative: true })).toBe(false);
  });

  it("treats a constraint object with only a comment as applying", () => {
    expect(rowApplies(outcome({ comment: "prose only" }), {})).toBe(true);
  });
});

describe("applicableOutcomes", () => {
  it("keeps all 8 v1 rows for a biosimilar and drops IMM and SWB for a small molecule", () => {
    const taxonomy = taxonomyV1();
    expect(applicableOutcomes(taxonomy, BIOLOGIC_SUBJECT)).toHaveLength(8);
    expect(applicableOutcomes(taxonomy, SMALL_MOLECULE_SUBJECT).map((o) => o.code)).toEqual([
      "EFF",
      "PER",
      "SAF",
      "HCRU",
      "COST",
      "PRO",
    ]);
  });
});

describe("membership predicates", () => {
  it("answers from the loaded taxonomy, not a literal list", () => {
    const v1 = taxonomyV1();
    const vTest = taxonomyVTest();

    expect(isValidOutcome(v1, "IMM")).toBe(true);
    expect(isValidOutcome(vTest, "IMM")).toBe(false);
    expect(isValidOutcome(vTest, "ANTIBODY")).toBe(true);

    expect(isValidDesign(v1, "RCT")).toBe(true);
    expect(isValidDesign(vTest, "RCT")).toBe(false);
    expect(isValidDesign(vTest, "TRIAL")).toBe(true);

    expect(isPrimaryEvidence(v1, "CLM")).toBe(true);
    expect(isPrimaryEvidence(v1, "SLR")).toBe(false);
    expect(isPrimaryEvidence(v1, "ECON")).toBe(false);
    expect(isPrimaryEvidence(vTest, "OBS")).toBe(true);
    expect(isPrimaryEvidence(vTest, "REVIEW")).toBe(false);
    expect(isPrimaryEvidence(vTest, "CLM")).toBe(false);
  });
});

describe("validation: synthesis flag", () => {
  it("rejects synthesis: true on a primary-evidence column", () => {
    const issues = issuesOf(
      brokenV1((doc) => {
        doc.designs[0]!["synthesis"] = true; // RCT is primary evidence
      }),
    );
    expect(issues.join("\n")).toContain("designs[0] (RCT): synthesis requires a column outside gap_rules.primary_evidence_columns");
  });
});

describe("synthesisColumns", () => {
  it("returns the designs flagged synthesis in v1 (SLR only — ECON is a model, not a synthesis)", () => {
    const v1 = taxonomyV1();
    expect(synthesisColumns(v1)).toEqual(["SLR"]);
  });
  it("survives through loadTaxonomy (flag is not dropped by toDesign)", () => {
    const v1 = taxonomyV1();
    expect(v1.designs.find((d) => d.code === "SLR")?.synthesis).toBe(true);
    expect(v1.designs.find((d) => d.code === "ECON")?.synthesis).toBeUndefined();
  });
});

describe("outcome search_terms (ADR-029)", () => {
  it("loads an outcome's search_terms verbatim and leaves it absent when not authored", () => {
    const t = loadTaxonomy(
      brokenV1((doc) => {
        doc.outcomes[0]!.search_terms = '"Treatment Outcome"[MeSH] OR efficacy[tiab]';
        delete doc.outcomes[1]!.search_terms;
      }),
    );
    expect(t.outcomes[0]!.search_terms).toBe('"Treatment Outcome"[MeSH] OR efficacy[tiab]');
    expect("search_terms" in t.outcomes[1]!).toBe(false);
  });

  it("rejects an empty search_terms string, naming the row", () => {
    const issues = issuesOf(brokenV1((doc) => { doc.outcomes[0]!.search_terms = "  "; }));
    expect(issues.join("\n")).toMatch(/\(EFF\)\.search_terms/);
  });
});
