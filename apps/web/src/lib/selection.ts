import type { SelectedCell } from "../components/Matrix";

export const TABS = ["matrix", "gaps", "provenance", "review", "agenda"] as const;
export type TabKey = (typeof TABS)[number];
export interface SelectionState { runId: string | null; cell: SelectedCell | null; tab: TabKey }

const isTab = (v: string | null): v is TabKey => v !== null && (TABS as readonly string[]).includes(v);

export function parseSelection(search: string): SelectionState {
  const p = new URLSearchParams(search);
  const raw = p.get("cell");
  const m = raw ? /^([^.]+)\.([^.]+)$/.exec(raw) : null;
  const tab = p.get("tab");
  return {
    runId: p.get("run") || null,
    cell: m ? { outcome: m[1]!, design: m[2]! } : null,
    tab: isTab(tab) ? tab : "matrix",
  };
}

export function serializeSelection(s: SelectionState): string {
  const p = new URLSearchParams();
  if (s.runId) p.set("run", s.runId);
  if (s.cell) p.set("cell", `${s.cell.outcome}.${s.cell.design}`);
  if (s.tab !== "matrix") p.set("tab", s.tab);
  const q = p.toString();
  return q ? `?${q}` : "";
}
