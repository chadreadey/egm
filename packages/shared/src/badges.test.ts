import { describe, expect, it } from "vitest";
import { coverageBadges } from "./badges";
import { buildMatrix, findCell } from "./matrix";
import type { CellCoverage, MatrixCell } from "./types";
import { BIOLOGIC_SUBJECT, makeStudy, taxonomyV1 } from "./__fixtures__/helpers";

function cellWith(coverage: Partial<CellCoverage>): MatrixCell {
  return {
    outcome: "EFF",
    design: "RCT",
    count: 1,
    study_ids: ["s"],
    state: "partial",
    coverage: { adult: false, pediatric: false, us: false, ex_us: false, indications: [], ...coverage },
    flags: [],
  };
}

describe("coverageBadges", () => {
  it("returns nothing when coverage is symmetric on both axes", () => {
    expect(coverageBadges(cellWith({ adult: true, pediatric: true, us: true, ex_us: true }))).toEqual([]);
    // no evidence at all is not a badge either - the cell state already says so
    expect(coverageBadges(cellWith({}))).toEqual([]);
  });

  it("marks one-sided population coverage", () => {
    expect(coverageBadges(cellWith({ adult: true }))).toEqual(["ADULT"]);
    expect(coverageBadges(cellWith({ pediatric: true }))).toEqual(["PEDS"]);
    expect(coverageBadges(cellWith({ adult: true, pediatric: true }))).toEqual([]);
  });

  it("marks one-sided geographic coverage", () => {
    expect(coverageBadges(cellWith({ us: true }))).toEqual(["US"]);
    expect(coverageBadges(cellWith({ ex_us: true }))).toEqual(["EX-US"]);
    expect(coverageBadges(cellWith({ us: true, ex_us: true }))).toEqual([]);
  });

  it("adds an n/N indication badge only when a denominator is supplied", () => {
    const cell = cellWith({ adult: true, pediatric: true, us: true, ex_us: true, indications: ["a", "b"] });
    expect(coverageBadges(cell)).toEqual([]);
    expect(coverageBadges(cell, 5)).toEqual(["2/5 IND"]);
    expect(coverageBadges(cell, 2)).toEqual([]);
  });

  it("never exceeds three badges", () => {
    const badges = coverageBadges(cellWith({ adult: true, us: true, indications: ["a"] }), 4);
    expect(badges).toEqual(["ADULT", "US", "1/4 IND"]);
    expect(badges).toHaveLength(3);
  });

  it("derives from a real matrix cell rather than being hand-authored", () => {
    const v1 = taxonomyV1();
    const study = makeStudy("s", "RCT", ["EFF"], {
      population: "adult",
      geography: "non-US",
      indication: "Crohn's disease",
    });
    const matrix = buildMatrix([study], v1, BIOLOGIC_SUBJECT, {
      indications: ["Crohn's disease", "ulcerative colitis", "rheumatoid arthritis"],
    });
    const cell = findCell(matrix, "EFF", "RCT")!;
    expect(cell.state).toBe("partial");
    expect(coverageBadges(cell, 3)).toEqual(["ADULT", "EX-US", "1/3 IND"]);
  });
});
