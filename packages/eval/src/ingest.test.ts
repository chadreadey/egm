import { describe, expect, it } from "vitest";
import { GoldCaseValidationError, ingestFromWorkbook, ingestWorkbook } from "./ingest";
import { testTaxonomy } from "./__fixtures__/scoring";
import { allUnknownGaps, buildWorkbook, studyRow, validStudyRows } from "./__fixtures__/workbook";

const taxonomy = testTaxonomy();

function issuesOf(fn: () => void): string[] {
  try {
    fn();
  } catch (err) {
    if (err instanceof GoldCaseValidationError) return err.issues;
    throw err;
  }
  throw new Error("expected GoldCaseValidationError to be thrown");
}

describe("round trip through a real .xlsx buffer (not just the in-memory workbook)", () => {
  it("parses a fully valid workbook written to and read back from a buffer", async () => {
    const wb = buildWorkbook({ studies: validStudyRows(5), gaps: allUnknownGaps() });
    const buffer = (await wb.xlsx.writeBuffer()) as unknown as Buffer;

    const { case: goldCase, warnings } = await ingestWorkbook(buffer, taxonomy);
    expect(goldCase.case_id).toBe("test-case");
    expect(goldCase.studies).toHaveLength(5);
    expect(goldCase.true_gaps).toHaveLength(8);
    // 5 valid studies, all synonym_only=no and source_tier=indexed -> rule 6 warns on both floors.
    expect(warnings.some((w) => w.includes("synonym_only"))).toBe(true);
    expect(warnings.some((w) => w.includes("grey"))).toBe(true);
  });
});

describe("rule 1 — design/outcome code not in the pinned taxonomy -> reject, row named", () => {
  it("rejects an unknown design code", () => {
    const wb = buildWorkbook({ studies: [studyRow({ design: "NOTAREALDESIGN" })] });
    const issues = issuesOf(() => ingestFromWorkbook(wb, taxonomy));
    expect(issues.some((i) => i.includes("Studies!row 3") && i.includes('design code "NOTAREALDESIGN"'))).toBe(true);
  });

  it("rejects an unknown outcome code", () => {
    const wb = buildWorkbook({ studies: [studyRow({ outcomes: "NOTAREALOUTCOME" })] });
    const issues = issuesOf(() => ingestFromWorkbook(wb, taxonomy));
    expect(issues.some((i) => i.includes("Studies!row 3") && i.includes('outcome code "NOTAREALOUTCOME"'))).toBe(true);
  });

  it("rejects an unknown code in the True gaps sheet", () => {
    const wb = buildWorkbook({ gaps: [{ outcome: "BOGUS", design: "TRIAL", status: "unknown" }] });
    const issues = issuesOf(() => ingestFromWorkbook(wb, taxonomy));
    expect(issues.some((i) => i.includes("True gaps!row 3") && i.includes('outcome code "BOGUS"'))).toBe(true);
  });
});

describe("rule 2 — empty outcomes -> reject, row named", () => {
  it("rejects a study row with a blank outcomes cell", () => {
    const wb = buildWorkbook({ studies: [studyRow({ outcomes: "" })] });
    const issues = issuesOf(() => ingestFromWorkbook(wb, taxonomy));
    expect(issues.some((i) => i.includes("Studies!row 3") && i.includes('"outcomes" must be non-empty'))).toBe(true);
  });
});

describe("rule 3 — no identifier on a study row -> reject, row named", () => {
  it("rejects a study row with no pmid/doi/nct_id", () => {
    const wb = buildWorkbook({ studies: [studyRow({ pmid: "", doi: "", nct_id: "" })] });
    const issues = issuesOf(() => ingestFromWorkbook(wb, taxonomy));
    expect(issues.some((i) => i.includes("Studies!row 3") && i.includes("at least one of pmid/doi/nct_id"))).toBe(true);
  });

  it("accepts a study row identified only by doi, or only by nct_id", () => {
    const wb = buildWorkbook({ studies: [studyRow({ pmid: "", doi: "10.1/y" }), studyRow({ pmid: "", nct_id: "NCT999", ref: "other" })] });
    const { case: goldCase } = ingestFromWorkbook(wb, taxonomy);
    expect(goldCase.studies).toHaveLength(2);
  });
});

describe("rule 4 — taxonomy_version missing or mismatched -> reject", () => {
  it("rejects a mismatched taxonomy_version", () => {
    const wb = buildWorkbook({ caseInfo: { taxonomy_version: "vSOMETHING-ELSE" } });
    const issues = issuesOf(() => ingestFromWorkbook(wb, taxonomy));
    expect(issues.some((i) => i.includes("taxonomy_version") && i.includes("vSOMETHING-ELSE"))).toBe(true);
  });

  it("rejects a missing taxonomy_version", () => {
    const wb = buildWorkbook({ caseInfo: { taxonomy_version: "" } });
    const issues = issuesOf(() => ingestFromWorkbook(wb, taxonomy));
    expect(issues.some((i) => i.includes('"taxonomy_version" is required'))).toBe(true);
  });
});

describe("rule 5 — confident_empty gap in a non-primary-evidence column -> reject, row named", () => {
  it("rejects confident_empty in REVIEW (a non-suppressing column per this taxonomy's gap_rules)", () => {
    const wb = buildWorkbook({ gaps: [{ outcome: "EFF", design: "REVIEW", status: "confident_empty" }] });
    const issues = issuesOf(() => ingestFromWorkbook(wb, taxonomy));
    expect(
      issues.some((i) => i.includes("True gaps!row 3") && i.includes("EFF/REVIEW") && i.includes("non-primary-evidence")),
    ).toBe(true);
  });

  it("accepts confident_empty in a genuine primary-evidence column", () => {
    const wb = buildWorkbook({ gaps: [{ outcome: "EFF", design: "TRIAL", status: "confident_empty" }] });
    const { case: goldCase } = ingestFromWorkbook(wb, taxonomy);
    expect(goldCase.true_gaps).toEqual([{ outcome: "EFF", design: "TRIAL", status: "confident_empty" }]);
  });
});

describe("rule 6 — fewer than 3 synonym_only or fewer than 2 grey rows -> WARN, never reject", () => {
  it("warns but still returns a case when both floors are missed", () => {
    const wb = buildWorkbook({ studies: validStudyRows(3) }); // 0 synonym_only, 0 grey
    const { case: goldCase, warnings } = ingestFromWorkbook(wb, taxonomy);
    expect(goldCase).toBeDefined();
    expect(warnings).toEqual([
      "Studies: only 0 synonym_only row(s) (need >= 3) — synonym stress test did not fully fire",
      "Studies: only 0 grey-tier row(s) (need >= 2) — grey-literature recall did not fully fire",
    ]);
  });

  it("does not warn once both floors are met", () => {
    const studies = [
      ...validStudyRows(3, { synonym_only: "yes" }),
      ...validStudyRows(2, { source_tier: "grey" }).map((s, i) => ({ ...s, pmid: `9${i}`, ref: `grey-${i}` })),
    ];
    const wb = buildWorkbook({ studies });
    const { warnings } = ingestFromWorkbook(wb, taxonomy);
    expect(warnings).toEqual([]);
  });
});

describe("rule 7 — duplicate identifier within a case -> reject, both rows named", () => {
  it("rejects two study rows sharing a pmid", () => {
    const wb = buildWorkbook({ studies: [studyRow({ pmid: "SAME" }), studyRow({ pmid: "SAME", ref: "dup" })] });
    const issues = issuesOf(() => ingestFromWorkbook(wb, taxonomy));
    expect(issues.some((i) => i.includes("Studies!row 4") && i.includes('duplicate pmid "SAME"') && i.includes("row 3"))).toBe(true);
  });

  it("treats doi identifiers case/prefix-insensitively for the duplicate check", () => {
    const wb = buildWorkbook({
      studies: [
        studyRow({ pmid: "", doi: "10.1/ABC", ref: "a" }),
        studyRow({ pmid: "", doi: "https://doi.org/10.1/abc", ref: "b" }),
      ],
    });
    const issues = issuesOf(() => ingestFromWorkbook(wb, taxonomy));
    expect(issues.some((i) => i.includes("duplicate doi"))).toBe(true);
  });
});

describe("never coerce a bad value", () => {
  it("rejects an unrecognized must_find value rather than guessing", () => {
    const wb = buildWorkbook({ studies: [studyRow({ must_find: "kinda" })] });
    const issues = issuesOf(() => ingestFromWorkbook(wb, taxonomy));
    expect(issues.some((i) => i.includes('"must_find"') && i.includes('"kinda" is not yes/no'))).toBe(true);
  });

  it("rejects an unrecognized source_tier value rather than guessing", () => {
    const wb = buildWorkbook({ studies: [studyRow({ source_tier: "somewhat-grey" })] });
    const issues = issuesOf(() => ingestFromWorkbook(wb, taxonomy));
    expect(issues.some((i) => i.includes('"source_tier"'))).toBe(true);
  });
});

describe("blank status in True gaps -> unknown, never rejected", () => {
  it("treats a blank status cell as unknown", () => {
    const wb = buildWorkbook({ gaps: [{ outcome: "EFF", design: "TRIAL", status: "" }] });
    const { case: goldCase } = ingestFromWorkbook(wb, taxonomy);
    expect(goldCase.true_gaps).toEqual([{ outcome: "EFF", design: "TRIAL", status: "unknown" }]);
  });
});

describe("multiple issues across rules are all collected before throwing", () => {
  it("reports more than one row's problem in a single thrown error", () => {
    const wb = buildWorkbook({
      studies: [studyRow({ design: "BAD1" }), studyRow({ pmid: "", doi: "", nct_id: "", ref: "no-id" })],
    });
    const issues = issuesOf(() => ingestFromWorkbook(wb, taxonomy));
    expect(issues.length).toBeGreaterThanOrEqual(2);
  });
});
