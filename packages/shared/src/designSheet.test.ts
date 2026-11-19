import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applyDesignSheet, DesignSheetValidationError, loadDesignSheet } from "./designSheet";
import { taxonomyV1 } from "./__fixtures__/helpers";
import type { DesignObservations } from "./types";

const rawSheet = (): Record<string, unknown> =>
  JSON.parse(readFileSync(new URL("../../../taxonomy/classify-sheet_v1.json", import.meta.url), "utf8")) as Record<string, unknown>;

const sheet = () => loadDesignSheet(rawSheet(), taxonomyV1());

function obs(overrides: Partial<DesignObservations>): DesignObservations {
  return {
    randomized_allocation: "no",
    synthesises_published_studies: "no",
    results_modelled: "no",
    data_source: "unclear",
    has_followup: "unclear",
    ...overrides,
  };
}

describe("loadDesignSheet", () => {
  it("loads the shipped sheet against the shipped taxonomy", () => {
    const s = sheet();
    expect(s.version).toMatch(/^classify-sheet\./);
    expect(s.rows[0]!.id).toBe("C-01");
    expect(s.fallback_id).toBe("C-06");
  });

  it("rejects an unknown design code, field, value, and a duplicate id, naming each", () => {
    const raw = rawSheet() as { rows: Array<Record<string, unknown>> };
    raw.rows.push({ id: "C-01", when: { data_source: ["fax"] }, then: "QUAL", fit: "exact", reason: "x", status: "open" });
    raw.rows.push({ id: "C-98", when: { colour: ["red"] }, then: "COH", fit: "exact", reason: "x", status: "open" });
    try {
      loadDesignSheet(raw, taxonomyV1());
      throw new Error("expected a throw");
    } catch (err) {
      expect(err).toBeInstanceOf(DesignSheetValidationError);
      const issues = (err as DesignSheetValidationError).issues.join("\n");
      expect(issues).toContain('duplicate id "C-01"');
      expect(issues).toContain('unknown design code "QUAL"');
      expect(issues).toContain('data_source has no value "fax"');
      expect(issues).toContain('unknown observation field "colour"');
    }
  });

  it("rejects a sheet written for another taxonomy version", () => {
    expect(() => loadDesignSheet({ ...rawSheet(), taxonomy_version: "v2" }, taxonomyV1())).toThrow(DesignSheetValidationError);
  });
});

describe("applyDesignSheet: the ladder", () => {
  it("a 'retrospective cohort' on claims data is CLM, whatever the model's own pick (the conflation this exists for)", () => {
    const v = applyDesignSheet(sheet(), obs({ data_source: "claims_or_pbm", has_followup: "yes" }), "COH");
    expect(v).toEqual({ design: "CLM", fit: "exact", rule: "C-04" });
  });

  it("single-time-point claims stay CLM, never XS (audit F2: XS would fabricate a payer gap)", () => {
    expect(applyDesignSheet(sheet(), obs({ data_source: "claims_or_pbm", has_followup: "no" }), "XS").design).toBe("CLM");
  });

  it("randomized allocation wins first, including a randomized switch study", () => {
    expect(applyDesignSheet(sheet(), obs({ randomized_allocation: "yes", data_source: "trial_collected", has_followup: "yes" }), "COH").rule).toBe("C-01");
  });

  it("a meta-analysis of randomized trials is SLR (rand describes the study's own participants)", () => {
    expect(applyDesignSheet(sheet(), obs({ synthesises_published_studies: "yes", data_source: "published_literature" }), "RCT").design).toBe("SLR");
  });

  it("observed costs from a claims dataset are CLM, a model is ECON", () => {
    expect(applyDesignSheet(sheet(), obs({ data_source: "claims_or_pbm", results_modelled: "no" }), "ECON").design).toBe("CLM");
    expect(applyDesignSheet(sheet(), obs({ results_modelled: "yes" }), "COH").design).toBe("ECON");
  });

  it("chart review with follow-up is COH; with follow-up unstated it is COH, approximate", () => {
    expect(applyDesignSheet(sheet(), obs({ data_source: "registry_or_ehr", has_followup: "yes" }), "XS")).toEqual({ design: "COH", fit: "exact", rule: "C-05" });
    expect(applyDesignSheet(sheet(), obs({ data_source: "registry_or_ehr", has_followup: "unclear" }), "XS")).toEqual({ design: "COH", fit: "approximate", rule: "C-09" });
  });

  it("a survey at one point in time is XS", () => {
    expect(applyDesignSheet(sheet(), obs({ data_source: "survey", has_followup: "no" }), "COH").design).toBe("XS");
  });

  it("an unclear field never forces a code: nothing fits, so the model's nearest code is used with fit poor", () => {
    expect(applyDesignSheet(sheet(), obs({}), "COH")).toEqual({ design: "COH", fit: "poor", rule: "C-06" });
  });
});
