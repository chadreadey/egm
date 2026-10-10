import { describe, expect, it } from "vitest";
import { parseSelection, serializeSelection } from "./selection";

describe("selection URL", () => {
  it("parses run, cell and tab", () => {
    expect(parseSelection("?run=r1&cell=IMM.CLM&tab=provenance")).toEqual({
      runId: "r1", cell: { outcome: "IMM", design: "CLM" }, tab: "provenance",
    });
  });
  it("defaults: no run, no cell, matrix tab", () => {
    expect(parseSelection("")).toEqual({ runId: null, cell: null, tab: "matrix" });
  });
  it("ignores malformed cell and unknown tab", () => {
    expect(parseSelection("?cell=IMM&tab=bogus")).toEqual({ runId: null, cell: null, tab: "matrix" });
    expect(parseSelection("?cell=.CLM").cell).toBeNull();
  });
  it("serializes, omitting empty parts and the default tab", () => {
    expect(serializeSelection({ runId: "r1", cell: { outcome: "IMM", design: "CLM" }, tab: "matrix" })).toBe("?run=r1&cell=IMM.CLM");
    expect(serializeSelection({ runId: null, cell: null, tab: "gaps" })).toBe("?tab=gaps");
    expect(serializeSelection({ runId: null, cell: null, tab: "matrix" })).toBe("");
  });
  it("round-trips", () => {
    const s = { runId: "abc", cell: { outcome: "SAF", design: "RCT" }, tab: "review" as const };
    expect(parseSelection(serializeSelection(s))).toEqual(s);
  });
});
