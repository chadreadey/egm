import { describe, expect, it } from "vitest";
import type { ScreenObservations } from "@egm/shared";
import { applyScreenSheet, SCREEN_SHEET } from "./screenSheet.js";

const base: ScreenObservations = {
  record_type: "study",
  human_subjects: "yes",
  drug_role: "intervention",
  evidence_type: "cohort",
  results: "reported",
};

describe("applyScreenSheet", () => {
  it("includes via the escape row when no rule excludes or parks the record", () => {
    expect(applyScreenSheet(base)).toEqual({ outcome: "include", rule: "S-99", reason: "S-99: no screening rule excluded this record" });
  });

  it.each([
    [{ record_type: "notice" }, "S-01"],
    [{ human_subjects: "no" }, "S-02"],
    [{ drug_role: "absent" }, "S-03"],
    [{ evidence_type: "review_narrative" }, "S-04"],
  ] as const)("excludes %o under %s", (override, rule) => {
    const verdict = applyScreenSheet({ ...base, ...override });
    expect(verdict.outcome).toBe("exclude");
    expect(verdict.rule).toBe(rule);
    expect(verdict.reason.startsWith(`${rule}: `)).toBe(true);
  });

  it("routes a class-only mention to review, not exclusion", () => {
    expect(applyScreenSheet({ ...base, drug_role: "class_only" })).toMatchObject({ outcome: "review", rule: "S-05" });
  });

  it("routes an unclear field a rule reads to review, naming the field and the row", () => {
    const verdict = applyScreenSheet({ ...base, human_subjects: "unclear" });
    expect(verdict).toEqual({ outcome: "review", rule: "S-07", reason: "S-07: human_subjects unclear, S-02 cannot decide" });
  });

  it("lets an earlier row decide before a later row's unclear field is reached (first match wins)", () => {
    expect(applyScreenSheet({ ...base, record_type: "notice", evidence_type: "unclear" })).toMatchObject({ outcome: "exclude", rule: "S-01" });
  });

  it("ignores unclear on a field no rule reads", () => {
    expect(applyScreenSheet({ ...base, results: "unclear" }).outcome).toBe("include");
  });

  it("keeps economic models and registrations — the records the v1 prompt silently deleted", () => {
    expect(applyScreenSheet({ ...base, evidence_type: "economic_model" }).outcome).toBe("include");
    expect(applyScreenSheet({ ...base, record_type: "registration", results: "planned_only" }).outcome).toBe("include");
  });

  it("never excludes on an unclear field, and every reason fits the 120-char provenance limit", () => {
    const fields = Object.keys(base) as Array<keyof ScreenObservations>;
    for (const f of fields) {
      const verdict = applyScreenSheet({ ...base, [f]: "unclear" });
      expect(verdict.outcome).not.toBe("exclude");
      expect(verdict.reason.length).toBeLessThanOrEqual(120);
    }
    expect(new Set(SCREEN_SHEET.map((r) => r.id)).size).toBe(SCREEN_SHEET.length);
  });
  describe("drug-role scope (S-08)", () => {
    const comparatorScope = { drug_roles: ["comparator", "one_arm_of_many"] } as const;

    it("excludes a record whose drug role is outside the scope, naming the role and the scope", () => {
      const verdict = applyScreenSheet({ ...base, drug_role: "intervention" }, comparatorScope);
      expect(verdict).toEqual({
        outcome: "exclude",
        rule: "S-08",
        reason: "S-08: drug role intervention outside run scope (comparator, one_arm_of_many)",
      });
    });

    it("includes a record whose drug role is in scope", () => {
      expect(applyScreenSheet({ ...base, drug_role: "comparator" }, comparatorScope).rule).toBe("S-99");
    });

    it("parks an unclear drug role for review instead of excluding it on scope", () => {
      const verdict = applyScreenSheet({ ...base, drug_role: "unclear" }, comparatorScope);
      expect(verdict.outcome).toBe("review");
      expect(verdict.rule).toBe("S-07");
    });

    it("lets the earlier rows keep their own reasons on a scoped run", () => {
      expect(applyScreenSheet({ ...base, human_subjects: "no", drug_role: "intervention" }, comparatorScope).rule).toBe("S-02");
    });

    it("treats an empty scope as no scope", () => {
      expect(applyScreenSheet({ ...base, drug_role: "intervention" }, { drug_roles: [] }).rule).toBe("S-99");
    });

    it("keeps the longest possible S-08 reason within the 120-char provenance limit", () => {
      const verdict = applyScreenSheet(
        { ...base, drug_role: "one_arm_of_many" },
        { drug_roles: ["intervention", "comparator", "switched_from", "switched_to"] },
      );
      expect(verdict.rule).toBe("S-08");
      expect(verdict.reason.length).toBeLessThanOrEqual(120);
    });
  });
});
