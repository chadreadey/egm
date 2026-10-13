import { describe, expect, it } from "vitest";
import { LEGACY_RUN_SUBJECT, SCOPED_DRUG_ROLES, subjectForRun, toTaxonomySubject } from "./runScope";

describe("subjectForRun", () => {
  it("rebuilds a run stored before ADR-028 with the biosimilar subject it was built with", () => {
    expect(subjectForRun({})).toEqual({ modality: "biosimilar", has_substitutable_alternative: true });
    expect(LEGACY_RUN_SUBJECT.basis).toMatch(/legacy/i);
  });

  it("uses the recorded subject and drops the basis text", () => {
    expect(subjectForRun({ taxonomy_subject: { modality: "biologic", basis: "stem" } })).toEqual({ modality: "biologic" });
  });

  it("keeps an unknown modality unknown rather than defaulting it", () => {
    expect(subjectForRun({ taxonomy_subject: { basis: "no signal" } })).toEqual({});
    expect(toTaxonomySubject({ basis: "x", has_substitutable_alternative: false })).toEqual({ has_substitutable_alternative: false });
  });
});

describe("SCOPED_DRUG_ROLES", () => {
  it("never offers a role the screening sheet already decides on its own", () => {
    for (const role of ["class_only", "absent", "unclear"]) {
      expect(SCOPED_DRUG_ROLES as readonly string[]).not.toContain(role);
    }
  });
});
