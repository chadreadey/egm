import { describe, expect, it } from "vitest";
import { renderMissReport } from "./diffReport";
import { scoreRun } from "./score";
import { goldCaseFixture, mapRunFixture, testTaxonomy } from "./__fixtures__/scoring";

const result = scoreRun(mapRunFixture(), goldCaseFixture(), testTaxonomy(), { pipeline_version: "test-pipeline@1" });
const report = renderMissReport(result);

describe("renderMissReport", () => {
  it("is markdown naming the case and pinned provenance", () => {
    expect(report).toContain("# Evidence Gap Mapper");
    expect(report).toContain("eval-fixture-case");
    expect(report).toContain("test-pipeline@1");
    expect(report).toContain("vEVAL-TEST");
  });

  it("states the stage of loss for each miss: not retrieved, excluded, misclassified", () => {
    expect(report).toContain("### Not retrieved");
    expect(report).toMatch(/s2 .*Not retrieved/s);

    expect(report).toContain("### Excluded at screening");
    expect(report).toMatch(/s3 .*Excluded at screening/s);
    expect(report).toContain('duplicate of another record');

    expect(report).toContain("### Misclassified");
    expect(report).toMatch(/s4 .*Misclassified/s);
    expect(report).toContain("design OBS"); // expected
    expect(report).toContain("design REVIEW"); // predicted
  });

  it("omits studies scored OK from the missed-studies section", () => {
    // s1 is OK; it must not appear under any of the three miss headings.
    const missedSection = report.slice(report.indexOf("## Missed studies"), report.indexOf("## False gaps"));
    expect(missedSection).not.toMatch(/\*\*s1 /);
  });

  it("lists false gaps and over-claims with their offending study ids", () => {
    expect(report).toContain("## False gaps (3)");
    expect(report).toContain("EFF / OBS");
    expect(report).toContain("SAF / TRIAL");
    expect(report).toContain("SAF / OBS");

    expect(report).toContain("## Over-claims (1)");
    expect(report).toContain("PRO / TRIAL");
    expect(report).toContain("run-extra1");
  });

  it("carries the gap-claim precision headline with raw counts, never a bare percentage", () => {
    expect(report).toMatch(/Gap-claim precision.*1 \/ 4/);
  });

  it("reads cleanly for a non-technical reviewer: no stray field names like 'must_find' or 'screen.include'", () => {
    expect(report).not.toContain("must_find:");
    expect(report).not.toContain("screen.include");
  });
});
