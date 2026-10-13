// The screening sheet (docs/01-architecture/prompt-contracts-v2.md, "The two sheets"). The model
// returns observations; this module decides inclusion. Ordered rows, first match wins, every row
// has a stable id a redline can reference.
//
// Phase 1 carries the provisional rows in code so a run can complete. Phase 2 moves them to a
// versioned JSON artifact next to taxonomy_v1.json, owned by the domain partner, hashed into run
// provenance. Until then SCREEN_SHEET_VERSION stands in for that hash.

import type { ScopedDrugRole, ScreenObservations } from "@egm/shared";

export const SCREEN_SHEET_VERSION = "screen-sheet.provisional.1";

export type ScreenOutcome = "include" | "exclude" | "review";
type Field = keyof ScreenObservations;

interface SheetRow {
  id: string;
  /** Fields the condition reads. If any is `unclear`, the row cannot decide and routes to review. */
  reads: Field[];
  when: (o: ScreenObservations) => boolean;
  then: ScreenOutcome;
  /** <= 120 chars with the id prefix; becomes the provenance-panel reason. */
  reason: string;
  status: "ratified" | "provisional" | "open";
}

export const SCREEN_SHEET: readonly SheetRow[] = [
  { id: "S-01", reads: ["record_type"], when: (o) => o.record_type === "notice", then: "exclude", reason: "record is a notice, not a study or registration", status: "ratified" },
  { id: "S-02", reads: ["human_subjects"], when: (o) => o.human_subjects === "no", then: "exclude", reason: "no human subjects", status: "provisional" },
  { id: "S-03", reads: ["drug_role"], when: (o) => o.drug_role === "absent", then: "exclude", reason: "drug under study does not appear", status: "provisional" },
  { id: "S-04", reads: ["evidence_type"], when: (o) => o.evidence_type === "review_narrative", then: "exclude", reason: "narrative review, no original or pooled data", status: "provisional" },
  { id: "S-05", reads: ["drug_role"], when: (o) => o.drug_role === "class_only", then: "review", reason: "names the drug class but not the molecule", status: "provisional" },
];

/** The escape row: nothing above excluded or parked the record. Asymmetric uncertainty (FM-3)
 * makes inclusion the default — a wrongly excluded study manufactures a false gap. */
const ESCAPE = { id: "S-99", reason: "no screening rule excluded this record" } as const;
/** Id for "a row could not be evaluated because a field it reads is unclear". */
const UNCLEAR_ID = "S-07";

/** A run's drug-role scope (ADR-027). Not a SCREEN_SHEET row because it is per-run input, not
 * sheet content; it is evaluated after every sheet row, so S-01..S-05 keep their reasons and an
 * unclear drug_role has already been parked by S-03. */
export interface ScreenScope {
  drug_roles: readonly ScopedDrugRole[];
}
const SCOPE_ID = "S-08";

export interface SheetVerdict {
  outcome: ScreenOutcome;
  rule: string;
  reason: string;
}

export function applyScreenSheet(observations: ScreenObservations, scope?: ScreenScope): SheetVerdict {
  for (const row of SCREEN_SHEET) {
    const unclear = row.reads.find((f) => observations[f] === "unclear");
    if (unclear !== undefined) {
      return { outcome: "review", rule: UNCLEAR_ID, reason: `${UNCLEAR_ID}: ${unclear} unclear, ${row.id} cannot decide` };
    }
    if (row.when(observations)) {
      return { outcome: row.then, rule: row.id, reason: `${row.id}: ${row.reason}` };
    }
  }
  if (scope !== undefined && scope.drug_roles.length > 0) {
    const role = observations.drug_role;
    if (!(scope.drug_roles as readonly string[]).includes(role)) {
      return {
        outcome: "exclude",
        rule: SCOPE_ID,
        reason: `${SCOPE_ID}: drug role ${role} outside run scope (${scope.drug_roles.join(", ")})`,
      };
    }
  }
  return { outcome: "include", rule: ESCAPE.id, reason: `${ESCAPE.id}: ${ESCAPE.reason}` };
}
