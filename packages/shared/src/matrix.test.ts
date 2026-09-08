import { describe, expect, it } from "vitest";
import { buildMatrix, findCell } from "./matrix";
import type { MatrixCell } from "./types";
import {
  BIOLOGIC_SUBJECT,
  makeStudy,
  SMALL_MOLECULE_SUBJECT,
  taxonomyV1,
  taxonomyVTest,
} from "./__fixtures__/helpers";

const v1 = taxonomyV1();
const vTest = taxonomyVTest();

function cell(matrix: ReturnType<typeof buildMatrix>, outcome: string, design: string): MatrixCell {
  const found = findCell(matrix, outcome, design);
  expect(found, `expected a ${outcome}/${design} cell`).toBeDefined();
  return found!;
}

describe("rows come from the taxonomy, not from code", () => {
  it("renders 8 rows x 6 columns under v1 for a biosimilar", () => {
    const matrix = buildMatrix([], v1, BIOLOGIC_SUBJECT);
    expect(matrix.taxonomy_version).toBe("v1");
    expect(matrix.outcomes).toHaveLength(8);
    expect(matrix.designs).toHaveLength(6);
    expect(matrix.cells).toHaveLength(48);
  });

  it("renders a different shape under a different taxonomy file", () => {
    const substitutableSmallMolecule = { modality: "small_molecule", has_substitutable_alternative: true };
    const matrix = buildMatrix([], vTest, substitutableSmallMolecule);
    expect(matrix.taxonomy_version).toBe("vTEST");
    expect(matrix.outcomes).toEqual(["WORKS", "STICKS", "MONEY", "REVERTS"]);
    expect(matrix.designs).toEqual(["TRIAL", "OBS", "REVIEW", "MODEL"]);
    expect(matrix.cells).toHaveLength(16);
  });

  it("suppresses an inapplicable row entirely - it is ABSENT, not empty (ADR-012)", () => {
    const antibodyStudy = makeStudy("s1", "TRIAL", ["ANTIBODY"]);
    const matrix = buildMatrix([antibodyStudy], vTest, SMALL_MOLECULE_SUBJECT);

    expect(matrix.outcomes).toEqual(["WORKS", "STICKS", "MONEY"]);
    expect(matrix.outcomes).not.toContain("ANTIBODY");
    expect(matrix.cells.some((c) => c.outcome === "ANTIBODY")).toBe(false);
    expect(findCell(matrix, "ANTIBODY", "TRIAL")).toBeUndefined();
    // and the study assigned to the suppressed row does not leak into any other row
    expect(matrix.cells.every((c) => c.count === 0)).toBe(true);
  });

  it("suppresses IMM and SWB under v1 for a small molecule", () => {
    const matrix = buildMatrix([], v1, SMALL_MOLECULE_SUBJECT);
    expect(matrix.outcomes).toEqual(["EFF", "PER", "SAF", "HCRU", "COST", "PRO"]);
    expect(matrix.cells).toHaveLength(36);
  });

  it("emits cells in row-major taxonomy order and is deterministic", () => {
    const studies = [
      makeStudy("a", "RCT", ["EFF"]),
      makeStudy("b", "CLM", ["COST", "HCRU"]),
      makeStudy("c", "SLR", ["PRO"]),
    ];
    const first = buildMatrix(studies, v1, BIOLOGIC_SUBJECT);
    const second = buildMatrix(studies, v1, BIOLOGIC_SUBJECT);
    expect(second).toEqual(first);
    expect(first.cells.slice(0, 6).map((c) => `${c.outcome}/${c.design}`)).toEqual([
      "EFF/RCT",
      "EFF/COH",
      "EFF/CLM",
      "EFF/XS",
      "EFF/SLR",
      "EFF/ECON",
    ]);
  });
});

describe("which studies count", () => {
  it("ignores excluded, unclassified and needs_review studies", () => {
    const studies = [
      makeStudy("in", "RCT", ["EFF"]),
      makeStudy("excluded", "RCT", ["EFF"], { include: false }),
      makeStudy("unclassified", "RCT", ["EFF"], { classified: false }),
      makeStudy("tray", "RCT", ["EFF"], { needs_review: true }),
    ];
    const matrix = buildMatrix(studies, v1, BIOLOGIC_SUBJECT);
    const eff = cell(matrix, "EFF", "RCT");
    expect(eff.count).toBe(1);
    expect(eff.study_ids).toEqual(["in"]);
  });

  it("counts a superseded pair once but keeps both ids in provenance", () => {
    const abstract = makeStudy("abs", "RCT", ["EFF"]);
    const paper = makeStudy("paper", "RCT", ["EFF"], { supersedes: "abs" });
    const matrix = buildMatrix([abstract, paper], v1, BIOLOGIC_SUBJECT);

    const eff = cell(matrix, "EFF", "RCT");
    expect(eff.count).toBe(1);
    expect(eff.study_ids).toEqual(["abs", "paper"]);
    expect(eff.state).toBe("evidence");
  });

  it("does not let a needs_review superseder retire the record it supersedes", () => {
    const abstract = makeStudy("abs", "RCT", ["EFF"]);
    const paper = makeStudy("paper", "RCT", ["EFF"], { supersedes: "abs", needs_review: true });
    const matrix = buildMatrix([abstract, paper], v1, BIOLOGIC_SUBJECT);
    const eff = cell(matrix, "EFF", "RCT");
    expect(eff.count).toBe(1);
    expect(eff.study_ids).toEqual(["abs"]);
  });

  it("counts a multi-outcome study in each of its rows", () => {
    const study = makeStudy("s", "COH", ["HCRU", "COST"]);
    const matrix = buildMatrix([study], v1, BIOLOGIC_SUBJECT);
    expect(cell(matrix, "HCRU", "COH").count).toBe(1);
    expect(cell(matrix, "COST", "COH").count).toBe(1);
    expect(cell(matrix, "EFF", "COH").count).toBe(0);
  });
});

describe("gap detection is not count == 0", () => {
  it("flags primary cells as gaps in a row that holds only an SLR (ADR-007)", () => {
    const slr = makeStudy("slr1", "SLR", ["EFF"]);
    const matrix = buildMatrix([slr], v1, BIOLOGIC_SUBJECT);

    for (const design of ["RCT", "COH", "CLM", "XS"]) {
      const c = cell(matrix, "EFF", design);
      expect(c.count, `${design} count`).toBe(0);
      expect(c.state, `${design} state`).toBe("gap");
    }
    expect(cell(matrix, "EFF", "SLR").state).toBe("evidence");
    expect(cell(matrix, "EFF", "ECON").state).toBe("not_scoreable");
  });

  it("flags the claims cell as a gap and a payer gap when a cost row holds only ECON models (ADR-010)", () => {
    const econ = [1, 2, 3, 4].map((n) =>
      makeStudy(`econ${n}`, "ECON", ["COST"], { indication: `indication-${n}` }),
    );
    const matrix = buildMatrix(econ, v1, BIOLOGIC_SUBJECT);

    const clm = cell(matrix, "COST", "CLM");
    expect(clm.count).toBe(0);
    expect(clm.state).toBe("gap");
    expect(clm.flags).toContain("payer_gap");
    expect(matrix.payer_gap_rows).toContain("COST");

    // the models are still evidence in their own column - they simply do not suppress
    expect(cell(matrix, "COST", "ECON").count).toBe(4);
    expect(cell(matrix, "COST", "ECON").state).toBe("evidence");
  });

  it("does not call a row a payer gap once its claims cell is filled", () => {
    const studies = [makeStudy("clm1", "CLM", ["COST"]), makeStudy("rct1", "RCT", ["EFF"])];
    const matrix = buildMatrix(studies, v1, BIOLOGIC_SUBJECT);
    expect(matrix.payer_gap_rows).not.toContain("COST");
    expect(matrix.payer_gap_rows).toContain("EFF");
    expect(cell(matrix, "COST", "CLM").flags).not.toContain("payer_gap");
    expect(cell(matrix, "EFF", "CLM").flags).toContain("payer_gap");
  });

  it("has no payer gaps at all under a profile with no payer-relevant column", () => {
    const matrix = buildMatrix([], vTest, SMALL_MOLECULE_SUBJECT);
    expect(matrix.payer_gap_rows).toEqual([]);
    expect(matrix.cells.every((c) => !c.flags.includes("payer_gap"))).toBe(true);
  });

  it("marks an empty non-primary cell not_scoreable, with empty coverage and no flags", () => {
    const matrix = buildMatrix([makeStudy("s", "RCT", ["PRO"])], v1, BIOLOGIC_SUBJECT);
    const slr = cell(matrix, "PRO", "SLR");
    expect(slr.state).toBe("not_scoreable");
    expect(slr.flags).toEqual([]);
    expect(slr.coverage).toEqual({ adult: false, pediatric: false, us: false, ex_us: false, indications: [] });
  });

  it("uses the loaded file's primary-evidence set, not v1's", () => {
    // Under vTEST only TRIAL and OBS are primary; an empty MODEL cell is not a gap.
    const matrix = buildMatrix([], vTest, SMALL_MOLECULE_SUBJECT);
    expect(cell(matrix, "WORKS", "TRIAL").state).toBe("gap");
    expect(cell(matrix, "WORKS", "OBS").state).toBe("gap");
    expect(cell(matrix, "WORKS", "REVIEW").state).toBe("not_scoreable");
    expect(cell(matrix, "WORKS", "MODEL").state).toBe("not_scoreable");
  });
});

describe("coverage", () => {
  it("is complete only when adult, pediatric, US and ex-US are all present", () => {
    const matrix = buildMatrix([makeStudy("s", "RCT", ["EFF"])], v1, BIOLOGIC_SUBJECT);
    const c = cell(matrix, "EFF", "RCT");
    expect(c.coverage).toEqual({
      adult: true,
      pediatric: true,
      us: true,
      ex_us: true,
      indications: ["Crohn's disease"],
    });
    expect(c.state).toBe("evidence");
    expect(c.flags).toEqual([]);
  });

  it("renders partial with a partial_coverage flag when only some populations are covered", () => {
    const study = makeStudy("s", "RCT", ["EFF"], { population: "adult", geography: "US" });
    const matrix = buildMatrix([study], v1, BIOLOGIC_SUBJECT);
    const c = cell(matrix, "EFF", "RCT");
    expect(c.coverage.adult).toBe(true);
    expect(c.coverage.pediatric).toBe(false);
    expect(c.coverage.ex_us).toBe(false);
    expect(c.state).toBe("partial");
    expect(c.flags).toEqual(["partial_coverage"]);
  });

  it("accumulates complete coverage across several studies", () => {
    const studies = [
      makeStudy("a", "COH", ["SAF"], { population: "adult", geography: "US" }),
      makeStudy("b", "COH", ["SAF"], { population: "pediatric", geography: "non-US" }),
    ];
    const matrix = buildMatrix(studies, v1, BIOLOGIC_SUBJECT);
    const c = cell(matrix, "SAF", "COH");
    expect(c.count).toBe(2);
    expect(c.state).toBe("evidence");
  });

  it("never treats unclear population or geography as coverage", () => {
    const study = makeStudy("s", "RCT", ["EFF"], {
      population: "unclear",
      geography: "unclear",
      indication: "unclear",
    });
    const matrix = buildMatrix([study], v1, BIOLOGIC_SUBJECT);
    const c = cell(matrix, "EFF", "RCT");
    expect(c.count).toBe(1);
    expect(c.coverage).toEqual({
      adult: false,
      pediatric: false,
      us: false,
      ex_us: false,
      indications: [],
    });
    expect(c.state).toBe("partial");
  });

  it("collects distinct indications and ignores the indication facet when no denominator is given", () => {
    const studies = [
      makeStudy("a", "RCT", ["EFF"], { indication: "Crohn's disease" }),
      makeStudy("b", "RCT", ["EFF"], { indication: "Crohn's disease" }),
      makeStudy("c", "RCT", ["EFF"], { indication: "unclear" }),
    ];
    const matrix = buildMatrix(studies, v1, BIOLOGIC_SUBJECT);
    const c = cell(matrix, "EFF", "RCT");
    expect(c.coverage.indications).toEqual(["Crohn's disease"]);
    expect(c.state).toBe("evidence");
  });

  it("downgrades to partial when a required indication is missing (ADR-013)", () => {
    const studies = [makeStudy("a", "RCT", ["EFF"], { indication: "Crohn's disease" })];
    const matrix = buildMatrix(studies, v1, BIOLOGIC_SUBJECT, {
      indications: ["Crohn's disease", "ulcerative colitis"],
    });
    const c = cell(matrix, "EFF", "RCT");
    expect(c.state).toBe("partial");
    expect(c.flags).toEqual(["partial_coverage"]);
  });

  it("is complete when every required indication is covered", () => {
    const studies = [
      makeStudy("a", "RCT", ["EFF"], { indication: "Crohn's disease" }),
      makeStudy("b", "RCT", ["EFF"], { indication: "ulcerative colitis" }),
    ];
    const matrix = buildMatrix(studies, v1, BIOLOGIC_SUBJECT, {
      indications: ["Crohn's disease", "ulcerative colitis"],
    });
    expect(cell(matrix, "EFF", "RCT").state).toBe("evidence");
  });

  it("does not count a superseded study's facets toward coverage", () => {
    const abstract = makeStudy("abs", "RCT", ["EFF"], { population: "pediatric", geography: "non-US" });
    const paper = makeStudy("paper", "RCT", ["EFF"], {
      supersedes: "abs",
      population: "adult",
      geography: "US",
    });
    const matrix = buildMatrix([abstract, paper], v1, BIOLOGIC_SUBJECT);
    const c = cell(matrix, "EFF", "RCT");
    expect(c.count).toBe(1);
    expect(c.coverage.pediatric).toBe(false);
    expect(c.coverage.ex_us).toBe(false);
    expect(c.state).toBe("partial");
  });
});
