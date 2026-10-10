import { describe, expect, it } from "vitest";
import { adjacentGap, cellAt, moveFocus, posOf } from "./gridNav";
import { makeCell, makeMatrix } from "../__fixtures__/matrixHelpers";

// 2 rows (A,B) × 3 cols (RCT,COH,SLR); gaps at A.COH and B.RCT.
const m = makeMatrix([
  makeCell({ outcome: "A", design: "RCT", state: "evidence", count: 2 }),
  makeCell({ outcome: "A", design: "COH", state: "gap" }),
  makeCell({ outcome: "A", design: "SLR", state: "evidence", count: 1 }),
  makeCell({ outcome: "B", design: "RCT", state: "gap" }),
  makeCell({ outcome: "B", design: "COH", state: "evidence", count: 5 }),
  makeCell({ outcome: "B", design: "SLR", state: "not_scoreable" }),
]);

describe("moveFocus", () => {
  it("moves and clamps", () => {
    expect(moveFocus({ row: 0, col: 0 }, "ArrowRight", false, 2, 3)).toEqual({ row: 0, col: 1 });
    expect(moveFocus({ row: 0, col: 0 }, "ArrowUp", false, 2, 3)).toEqual({ row: 0, col: 0 });
    expect(moveFocus({ row: 1, col: 2 }, "ArrowDown", false, 2, 3)).toEqual({ row: 1, col: 2 });
    expect(moveFocus({ row: 1, col: 1 }, "ArrowLeft", false, 2, 3)).toEqual({ row: 1, col: 0 });
  });
  it("Home/End go to row ends; with ctrl to grid corners", () => {
    expect(moveFocus({ row: 1, col: 1 }, "Home", false, 2, 3)).toEqual({ row: 1, col: 0 });
    expect(moveFocus({ row: 0, col: 1 }, "End", false, 2, 3)).toEqual({ row: 0, col: 2 });
    expect(moveFocus({ row: 1, col: 1 }, "Home", true, 2, 3)).toEqual({ row: 0, col: 0 });
    expect(moveFocus({ row: 0, col: 0 }, "End", true, 2, 3)).toEqual({ row: 1, col: 2 });
  });
});

describe("adjacentGap", () => {
  it("steps forward and backward in row-major order and wraps", () => {
    expect(adjacentGap(m, null, 1)).toEqual({ row: 0, col: 1 });
    expect(adjacentGap(m, { row: 0, col: 1 }, 1)).toEqual({ row: 1, col: 0 });
    expect(adjacentGap(m, { row: 1, col: 0 }, 1)).toEqual({ row: 0, col: 1 });
    expect(adjacentGap(m, { row: 0, col: 1 }, -1)).toEqual({ row: 1, col: 0 });
    expect(adjacentGap(m, null, -1)).toEqual({ row: 1, col: 0 });
  });
  it("returns null when there are no gaps", () => {
    const none = makeMatrix([makeCell({ outcome: "A", design: "RCT", state: "evidence", count: 1 })]);
    expect(adjacentGap(none, null, 1)).toBeNull();
  });
});

describe("cellAt / posOf", () => {
  it("round-trips", () => {
    expect(posOf(m, "B", "COH")).toEqual({ row: 1, col: 1 });
    expect(cellAt(m, { row: 1, col: 1 })?.count).toBe(5);
    expect(posOf(m, "Z", "RCT")).toBeNull();
  });
});
