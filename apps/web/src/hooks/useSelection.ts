import { useCallback, useEffect, useRef, useState } from "react";
import type { SelectedCell } from "../components/Matrix";
import { parseSelection, serializeSelection, type SelectionState, type TabKey } from "../lib/selection";

export interface UseSelection {
  selection: SelectionState;
  selectCell: (cell: SelectedCell | null) => void;
  setTab: (tab: TabKey) => void;
  setRun: (runId: string | null) => void;
}

function write(next: SelectionState, mode: "replace" | "push") {
  const url = `${window.location.pathname}${serializeSelection(next)}${window.location.hash}`;
  if (mode === "push") window.history.pushState(null, "", url);
  else window.history.replaceState(null, "", url);
}

/** Run / cell / tab selection mirrored into the URL so any view is linkable (spec §3). */
export function useSelection(): UseSelection {
  const [selection, setSelection] = useState<SelectionState>(() => parseSelection(window.location.search));
  const ref = useRef(selection);

  useEffect(() => {
    ref.current = selection;
  }, [selection]);

  useEffect(() => {
    const onPop = () => {
      const next = parseSelection(window.location.search);
      ref.current = next;
      setSelection(next);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const update = useCallback((patch: Partial<SelectionState>, mode: "replace" | "push") => {
    const next = { ...ref.current, ...patch };
    ref.current = next;
    write(next, mode);
    setSelection(next);
  }, []);

  return {
    selection,
    selectCell: useCallback((cell: SelectedCell | null) => update({ cell }, "replace"), [update]),
    setTab: useCallback((tab: TabKey) => update({ tab }, "replace"), [update]),
    // Same run id (e.g. null -> null when submitting from the demo) must not add a duplicate entry.
    setRun: useCallback(
      (runId: string | null) => update({ runId, cell: null, tab: "matrix" }, runId === ref.current.runId ? "replace" : "push"),
      [update],
    ),
  };
}
