import { afterEach, describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import React from "react";
import { useSelection } from "./useSelection";

afterEach(() => window.history.replaceState(null, "", "/"));

describe("useSelection", () => {
  it("reads the initial URL", () => {
    window.history.replaceState(null, "", "/?run=r1&cell=EFF.RCT&tab=gaps");
    const { result } = renderHook(() => useSelection());
    expect(result.current.selection).toEqual({ runId: "r1", cell: { outcome: "EFF", design: "RCT" }, tab: "gaps" });
  });
  it("selectCell and setTab replace history; setRun pushes and clears the cell", () => {
    const { result } = renderHook(() => useSelection());
    const start = window.history.length;
    act(() => result.current.selectCell({ outcome: "IMM", design: "CLM" }));
    act(() => result.current.setTab("provenance"));
    expect(window.history.length).toBe(start);
    expect(window.location.search).toBe("?cell=IMM.CLM&tab=provenance");
    act(() => result.current.setRun("r2"));
    expect(window.history.length).toBe(start + 1);
    expect(result.current.selection).toEqual({ runId: "r2", cell: null, tab: "matrix" });
    expect(window.location.search).toBe("?run=r2");
  });
  it("follows popstate (Back across runs)", () => {
    const { result } = renderHook(() => useSelection());
    act(() => {
      window.history.replaceState(null, "", "/?run=r9");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(result.current.selection.runId).toBe("r9");
  });
  it("StrictMode: setRun pushes exactly one history entry", () => {
    const { result } = renderHook(() => useSelection(), { wrapper: React.StrictMode });
    const start = window.history.length;
    act(() => result.current.setRun("r2"));
    expect(window.history.length).toBe(start + 1);
  });
});
