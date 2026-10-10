import { describe, expect, it } from "vitest";
import type { Taxonomy } from "@egm/shared";
import { cornerBadges, rowHasSynthesis } from "./cornerBadges";
import { makeCell, makeMatrix } from "../__fixtures__/matrixHelpers";
import { fiveRowTaxonomy } from "../__fixtures__/testTaxonomy";

const tax: Taxonomy = {
  ...fiveRowTaxonomy,
  designs: fiveRowTaxonomy.designs.map((d) => (d.code === "SLR" ? { ...d, synthesis: true } : d)),
};

describe("cornerBadges", () => {
  it("marks a primary cell with studies as a synthesis gap when its row has no review", () => {
    const rct = makeCell({ outcome: "A", design: "RCT", state: "evidence", count: 3 });
    const m = makeMatrix([rct, makeCell({ outcome: "A", design: "SLR", state: "evidence", count: 0 })]);
    expect(rowHasSynthesis(m, tax, "A")).toBe(false);
    expect(cornerBadges(rct, m, tax).map((b) => b.glyph)).toEqual(["S"]);
  });
  it("no synthesis-gap badge when the row has a review", () => {
    const rct = makeCell({ outcome: "A", design: "RCT", state: "evidence", count: 3 });
    const m = makeMatrix([rct, makeCell({ outcome: "A", design: "SLR", state: "evidence", count: 2 })]);
    expect(cornerBadges(rct, m, tax)).toEqual([]);
  });
  it("never on gaps, empty cells, or non-primary columns", () => {
    const gap = makeCell({ outcome: "A", design: "RCT", state: "gap" });
    const slr = makeCell({ outcome: "A", design: "SLR", state: "evidence", count: 1 });
    const m = makeMatrix([gap, slr]);
    expect(cornerBadges(gap, m, tax)).toEqual([]);
    expect(cornerBadges(slr, m, tax)).toEqual([]);
  });
  it("reads the synthesis flag, not the code 'SLR' (a renamed review column still works)", () => {
    const renamed: Taxonomy = {
      ...tax,
      designs: [tax.designs[0]!, { ...tax.designs[1]!, code: "REV" }],
      gap_rules: { primary_evidence_columns: ["RCT"], non_suppressing_columns: ["REV"] },
    };
    const rct = makeCell({ outcome: "A", design: "RCT", state: "evidence", count: 3 });
    const m = makeMatrix([rct, makeCell({ outcome: "A", design: "REV", state: "evidence", count: 1 })]);
    expect(cornerBadges(rct, m, renamed)).toEqual([]);
  });
  it("maps cell flags to T and G in a stable order", () => {
    const c = makeCell({ outcome: "A", design: "RCT", state: "evidence", count: 1, flags: ["grey_only", "trial_in_progress"] });
    const m = makeMatrix([c, makeCell({ outcome: "A", design: "SLR", state: "evidence", count: 1 })]);
    expect(cornerBadges(c, m, tax).map((b) => b.glyph)).toEqual(["T", "G"]);
  });
});
