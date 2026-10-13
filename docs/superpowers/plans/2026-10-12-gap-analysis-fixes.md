# Gap-Analysis Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make a run's gaps reflect the question the user asked and the drug they named: honour a drug-role scope, pick the taxonomy subject per drug instead of hardcoding "biosimilar", search with real PubMed vocabulary instead of row labels as phrases, and stop calling a corpus COMPLETE when retrieval was cut off.

**Architecture:** Four independent fixes, each landing in the layer that owns it — shared types and pure helpers in `packages/shared`, decisions in `packages/pipeline` (screening sheet, synonym/subject resolution, query generation, synthesis evidence base), then wiring in the orchestrator, the API body schema, the web form, and the analyzer. Every new decision is persisted on the `MapRun` so a stored run re-renders the matrix it was built with.

**Tech Stack:** TypeScript (strict, `exactOptionalPropertyTypes`), pnpm workspaces, vitest, zod, Fastify, React + Testing Library.

**Spec:** No separate spec doc. The evidence is the stored production run `94b73e48-3e86-408b-9887-e2a7d78a2e26` (tamoxifen, 2026-10-11, context "find studies where tamoxifen is the primary comparator not the intervention"), audited with `pnpm analyze-run`:
- `input.context` was accepted and stored but never reached the pipeline. The screener had already tagged 100 included records `drug_role: comparator` vs 342 intervention / one-of-many, and nothing used it.
- The subject was the hardcoded `{ modality: "biosimilar", has_substitutable_alternative: true }`, so the Immunogenicity and Switch-back rows rendered for a small molecule. Two of three gap narratives were about those rows; the third says the gap "may simply reflect biological irrelevance".
- Queries ANDed the drug with taxonomy labels as exact phrases: `"Clinical effectiveness" OR "Persistence and adherence"` matched 29 records, the switch-back/safety query 3, the costs query 230. The map mirrors the queries.
- ClinicalTrials.gov matched 808 and the run fetched 300 (cap), yet the evidence base rendered COMPLETE because completeness only counts screening, and the narratives said "no claims-based evidence exists".

## Before you start

- **Branch from `origin/main`, not local `main`.** Local `main` is 3 commits behind (EGM-37 retrieval cap, UI revamp, synonym fixes). Everything below is written against `origin/main` at `a61ac9b`. Use superpowers:using-git-worktrees, then `pnpm install --frozen-lockfile` in the worktree (root typecheck/test fail on missing `zod` otherwise).
- Run the whole suite once to get a green baseline: `pnpm typecheck && pnpm lint && pnpm test && pnpm hygiene`.

## Global Constraints

- `exactOptionalPropertyTypes` is on: never assign `undefined` to an optional property — build objects field by field or use conditional spreads (`...(x !== undefined ? { x } : {})`), as the existing code does.
- No outcome or design code is hardcoded in `packages/shared` or in matrix/query logic (ADR-004). Rows are read from the loaded taxonomy.
- No hand-added drug names (ADR-025). Subject resolution may use naming *rules* (USAN stems) and fixture/RxNorm data, never a per-drug table.
- Every screening reason is ≤ 120 characters including its `S-xx: ` prefix.
- Errors and shortfalls name their class, never a guessed cause (FM-7). "Capped" and "unread" are never reported as each other (ADR-026).
- Inclusion is the default under uncertainty (FM-3): an `unclear` field routes to review, never to exclusion.
- Bump `packages/pipeline/package.json` `version` on any change to prompts, stage logic, or query generation (runPipeline.ts header). This plan bumps it once, in Task 6.
- Bump `SCREEN_SHEET_VERSION` whenever the screening sheet's rows change (Task 3).

## Review Focus

- **Runs stored before this change** (no `taxonomy_subject`) must re-render exactly the matrix they were built with, i.e. the biosimilar subject — pinned in Task 1 (`subjectForRun` legacy test) and Task 6 (provenance test).
- **`drug_role: unclear` on a scoped run** must park the record for review, not exclude it — pinned in Task 3.
- **Runs whose queries predate `fetched_count`** must render the evidence base as UNREPORTED, never COMPLETE — pinned in Task 5.
- **A `-mab` drug that also has FDA-suffixed biosimilars** (ustekinumab) must resolve to `biosimilar`, not `biologic`, or the M1 use case loses its Switch-back row — pinned in Task 2.
- **A taxonomy row with no `search_terms`** must still be searched, by its label as a phrase (today's behaviour) — pinned in Task 4.

## File Structure

| File | Change | Responsibility |
|---|---|---|
| `packages/shared/src/types.ts` | modify | `ScopedDrugRole`, `RunSubject`, `MapRunInput.drug_roles`, `MapRun.taxonomy_subject`, `TaxonomyOutcome.search_terms` |
| `packages/shared/src/runScope.ts` | create | `SCOPED_DRUG_ROLES`, `LEGACY_RUN_SUBJECT`, `subjectForRun()` |
| `packages/shared/src/retrievalCoverage.ts` | modify | `RetrievalShortfall`, `summarizeRetrieval()` |
| `packages/shared/src/taxonomy.ts` | modify | load `search_terms` |
| `packages/shared/src/index.ts` | modify | export `runScope` |
| `taxonomy/taxonomy_v1.json` | modify | provisional `search_terms` per row |
| `packages/pipeline/src/synonyms/modality.ts` | create | `resolveSubject(syn)` |
| `packages/pipeline/src/synonyms/index.ts` | modify | export `resolveSubject` |
| `packages/pipeline/src/stages/screenSheet.ts` | modify | scope row S-08, `ScreenScope` |
| `packages/pipeline/src/stages/screen.ts` | modify | `scope` param threaded to the sheet |
| `packages/pipeline/src/stages/synthesize.ts` | modify | `EvidenceBase.retrieval`, verdict rendering |
| `packages/pipeline/src/orchestrator/runPipeline.ts` | modify | wiring; exported `buildQueriesForSubject`, `outcomeSearchClause` |
| `packages/pipeline/package.json` | modify | version bump |
| `apps/api/src/server.ts` | modify | accept `drug_roles` |
| `apps/api/src/__tests__/provenance.test.ts` | modify | rebuild via `subjectForRun` |
| `apps/web/src/components/InputRail.tsx` | modify | Drug role select; honest Context copy |
| `apps/web/src/components/shell/ProfileNotice.tsx` | create | names suppressed rows and why |
| `apps/web/src/components/shell/AppShell.tsx` | modify | `subjectForRun(run)`; render `ProfileNotice` |
| `apps/web/src/lib/taxonomySubject.ts` | delete | replaced by `subjectForRun` |
| `scripts/analyze-run.ts` | modify | `subjectForRun(run)` |
| `docs/05-process/decision-log.md` | modify | ADR-027, ADR-028, ADR-029 |

---

### Task 1: Shared run scope and subject types

**Files:**
- Modify: `packages/shared/src/types.ts`
- Create: `packages/shared/src/runScope.ts`
- Modify: `packages/shared/src/index.ts`
- Test: `packages/shared/src/runScope.test.ts`

**Interfaces:**
- Produces: `type ScopedDrugRole`, `interface RunSubject { modality?: string; has_substitutable_alternative?: boolean; basis: string }`, `MapRunInput.drug_roles?: ScopedDrugRole[]`, `MapRun.taxonomy_subject?: RunSubject`, `SCOPED_DRUG_ROLES` (readonly tuple), `LEGACY_RUN_SUBJECT: RunSubject`, `subjectForRun(run: Pick<MapRun, "taxonomy_subject">): TaxonomySubject`, `toTaxonomySubject(s: RunSubject): TaxonomySubject`.

- [ ] **Step 1: Write the failing test** — `packages/shared/src/runScope.test.ts`

```ts
import { describe, expect, it } from "vitest";
import { LEGACY_RUN_SUBJECT, SCOPED_DRUG_ROLES, subjectForRun, toTaxonomySubject } from "./runScope";

describe("subjectForRun", () => {
  it("rebuilds a run stored before ADR-028 with the biosimilar subject it was built with", () => {
    expect(subjectForRun({})).toEqual({ modality: "biosimilar", has_substitutable_alternative: true });
    expect(LEGACY_RUN_SUBJECT.basis).toMatch(/legacy/i);
  });

  it("uses the recorded subject and drops the basis text", () => {
    expect(subjectForRun({ taxonomy_subject: { modality: "biologic", basis: "stem" } })).toEqual({ modality: "biologic" });
  });

  it("keeps an unknown modality unknown rather than defaulting it", () => {
    expect(subjectForRun({ taxonomy_subject: { basis: "no signal" } })).toEqual({});
    expect(toTaxonomySubject({ basis: "x", has_substitutable_alternative: false })).toEqual({ has_substitutable_alternative: false });
  });
});

describe("SCOPED_DRUG_ROLES", () => {
  it("never offers a role the screening sheet already decides on its own", () => {
    for (const role of ["class_only", "absent", "unclear"]) {
      expect(SCOPED_DRUG_ROLES as readonly string[]).not.toContain(role);
    }
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @egm/shared exec vitest run src/runScope.test.ts`
Expected: FAIL — cannot resolve `./runScope`.

- [ ] **Step 3: Add the types** — in `packages/shared/src/types.ts`, directly after the `ScreenObservations` interface:

```ts
/** Drug roles a run can be scoped to (ADR-027). `class_only`, `absent` and `unclear` are never a
 * scope: S-03, S-05 and S-07 decide those records whatever the scope says. */
export type ScopedDrugRole = Exclude<ScreenObservations["drug_role"], "class_only" | "absent" | "unclear">;

/** The taxonomy-applicability subject a run was built with (ADR-028), plus the evidence for it.
 * Structurally a `TaxonomySubject` with a `basis`; an absent field means "unknown", which
 * `rowApplies` reads as "does not apply" — never a guess. */
export interface RunSubject {
  modality?: string;
  has_substitutable_alternative?: boolean;
  /** Why this subject was chosen, in words a reviewer can check. Shown in the UI. */
  basis: string;
}
```

In `MapRunInput`, after `analyst_note`:

```ts
  /** Restrict the map to records where the drug plays one of these roles (ADR-027). Absent or
   * empty means every role. Enforced by screening-sheet row S-08 after the model call, so a
   * scope change never invalidates cached observations. */
  drug_roles?: ScopedDrugRole[];
```

In `MapRun`, after `model_ids`:

```ts
  /** The subject this run's rows were judged against (ADR-028). Absent on runs recorded before
   * it existed; those were all built with the fixed biosimilar subject — see `subjectForRun`. */
  taxonomy_subject?: RunSubject;
```

- [ ] **Step 4: Create `packages/shared/src/runScope.ts`**

```ts
// Per-run scope and subject helpers (ADR-027, ADR-028). The matrix is a pure function of studies,
// taxonomy and subject, so every renderer — pipeline, web, analyzer, eval — must rebuild a stored
// run with the subject it was built with. `subjectForRun` is the single place that decides that.
import type { TaxonomySubject } from "./taxonomy";
import type { MapRun, RunSubject, ScopedDrugRole } from "./types";

export const SCOPED_DRUG_ROLES = [
  "intervention",
  "comparator",
  "switched_from",
  "switched_to",
  "one_arm_of_many",
] as const satisfies readonly ScopedDrugRole[];

/** Every run before ADR-028 was built with this fixed subject (the M1 placeholder). */
export const LEGACY_RUN_SUBJECT: RunSubject = {
  modality: "biosimilar",
  has_substitutable_alternative: true,
  basis: "legacy: runs recorded before ADR-028 were all built with the fixed biosimilar subject",
};

/** Drops `basis`. Built field by field: absent stays absent (`exactOptionalPropertyTypes`). */
export function toTaxonomySubject(s: RunSubject): TaxonomySubject {
  const out: TaxonomySubject = {};
  if (s.modality !== undefined) out.modality = s.modality;
  if (s.has_substitutable_alternative !== undefined) out.has_substitutable_alternative = s.has_substitutable_alternative;
  return out;
}

export function subjectForRun(run: Pick<MapRun, "taxonomy_subject">): TaxonomySubject {
  return toTaxonomySubject(run.taxonomy_subject ?? LEGACY_RUN_SUBJECT);
}
```

In `packages/shared/src/index.ts`, append: `export * from "./runScope";`

- [ ] **Step 5: Run the tests and typecheck**

Run: `pnpm --filter @egm/shared exec vitest run && pnpm --filter @egm/shared typecheck`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add packages/shared/src/types.ts packages/shared/src/runScope.ts packages/shared/src/runScope.test.ts packages/shared/src/index.ts
git commit -m "shared: run drug-role scope and recorded taxonomy subject (ADR-027, ADR-028)"
```

---

### Task 2: Resolve the taxonomy subject from the drug's names

**Files:**
- Create: `packages/pipeline/src/synonyms/modality.ts`
- Modify: `packages/pipeline/src/synonyms/index.ts`
- Test: `packages/pipeline/src/synonyms/modality.test.ts`

**Interfaces:**
- Consumes: `RunSubject` (Task 1); `DrugSynonyms` from `./expand` (`base`, `biosimilar_suffixed`).
- Produces: `resolveSubject(syn: DrugSynonyms): RunSubject`.

Decision rule, most specific first:
1. Any FDA-suffixed biosimilar name in the family → `{ modality: "biosimilar", has_substitutable_alternative: true }`. Same as the M1 subject, so ustekinumab and the gold-set biologics are unchanged.
2. The base name ends in a USAN biologic stem (`-mab`, `-cept`) → `{ modality: "biologic" }`. `has_substitutable_alternative` stays unknown, so Switch-back is suppressed, which is correct for a biologic with no biosimilar.
3. Otherwise, everything unknown. Immunogenicity and Switch-back are both suppressed (ADR-012: "a constraint the subject says nothing about is false"). No small-molecule profile exists yet, so this is the honest default, and the UI says so (Task 8).

- [ ] **Step 1: Write the failing test** — `packages/pipeline/src/synonyms/modality.test.ts`

```ts
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { applicableOutcomes, loadTaxonomy, toTaxonomySubject } from "@egm/shared";
import { expandDrug, type DrugSynonyms } from "./expand";
import { resolveSubject } from "./modality";
import { loadBiosimilarFixture } from "./purpleBook";

const taxonomy = loadTaxonomy(
  JSON.parse(readFileSync(fileURLToPath(new URL("../../../../taxonomy/taxonomy_v1.json", import.meta.url)), "utf8")),
);

function syn(base: string, biosimilar_suffixed: string[] = []): DrugSynonyms {
  return { input: base, base, generics: [base, ...biosimilar_suffixed], brands: [], biosimilar_suffixed };
}

describe("resolveSubject", () => {
  it("calls a drug with FDA-suffixed biosimilars a biosimilar subject, even when its name has a -mab stem", () => {
    const s = resolveSubject(syn("ustekinumab", ["ustekinumab-auub"]));
    expect(s.modality).toBe("biosimilar");
    expect(s.has_substitutable_alternative).toBe(true);
    expect(s.basis).toContain("ustekinumab-auub");
  });

  it("calls a -mab or -cept drug with no biosimilar names a biologic, substitution unknown", () => {
    expect(resolveSubject(syn("risankizumab"))).toMatchObject({ modality: "biologic" });
    expect(resolveSubject(syn("risankizumab")).has_substitutable_alternative).toBeUndefined();
    expect(resolveSubject(syn("abatacept")).modality).toBe("biologic");
  });

  it("leaves a drug with no biologic signal unknown, so class-specific rows are suppressed", () => {
    const s = resolveSubject(syn("tamoxifen"));
    expect(s.modality).toBeUndefined();
    expect(s.has_substitutable_alternative).toBeUndefined();
    const rows = applicableOutcomes(taxonomy, toTaxonomySubject(s)).map((o) => o.code);
    expect(rows).not.toContain("IMM");
    expect(rows).not.toContain("SWB");
    expect(rows).toContain("EFF");
  });

  it("resolves the real fixture's ustekinumab family to the M1 subject (no regression for M1)", async () => {
    const expanded = await expandDrug("ustekinumab", { fixture: loadBiosimilarFixture() });
    expect(toTaxonomySubject(resolveSubject(expanded))).toEqual({ modality: "biosimilar", has_substitutable_alternative: true });
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm --filter @egm/pipeline exec vitest run src/synonyms/modality.test.ts`
Expected: FAIL — cannot resolve `./modality`.

- [ ] **Step 3: Implement** — `packages/pipeline/src/synonyms/modality.ts`

```ts
// Taxonomy subject per run (ADR-028; ADR-012 "Determining drug class per run is a new step").
// Replaces M1's hardcoded biosimilar subject, which rendered Immunogenicity and Switch-back for
// small molecules: a full row of false gaps by category error.
//
// Only evidence we already hold is used: the FDA-suffixed names synonym expansion found, and USAN
// naming stems. No per-drug table (ADR-025). Anything we cannot show stays unknown, and an unknown
// constraint suppresses its row (rowApplies), which is the safe direction: a missing row is
// visible in the UI (ProfileNotice), whereas a row of false gaps reads as a finding.

import type { RunSubject } from "@egm/shared";
import type { DrugSynonyms } from "./expand";

/** USAN stems that only biologics carry: monoclonal antibodies and receptor-fusion proteins. */
const BIOLOGIC_STEMS = ["mab", "cept"] as const;

export function resolveSubject(syn: DrugSynonyms): RunSubject {
  if (syn.biosimilar_suffixed.length > 0) {
    const shown = syn.biosimilar_suffixed.slice(0, 3).join(", ");
    return {
      modality: "biosimilar",
      has_substitutable_alternative: true,
      basis: `FDA-suffixed biosimilar names found for ${syn.base} (${shown})`,
    };
  }
  const base = syn.base.trim().toLowerCase();
  const stem = BIOLOGIC_STEMS.find((s) => base.endsWith(s));
  if (stem !== undefined) {
    return {
      modality: "biologic",
      basis: `${syn.base} carries the USAN biologic stem -${stem}; no biosimilar names found`,
    };
  }
  return {
    basis: `no biologic signal for ${syn.base}; modality unknown, so modality- and substitution-specific rows are omitted`,
  };
}
```

In `packages/pipeline/src/synonyms/index.ts`, add: `export { resolveSubject } from "./modality";` (match the file's existing export style).

- [ ] **Step 4: Run the tests**

Run: `pnpm --filter @egm/pipeline exec vitest run src/synonyms`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/pipeline/src/synonyms/modality.ts packages/pipeline/src/synonyms/modality.test.ts packages/pipeline/src/synonyms/index.ts
git commit -m "pipeline: resolve the taxonomy subject per drug instead of hardcoding biosimilar (ADR-028)"
```

---

### Task 3: Drug-role scope as screening-sheet row S-08

**Files:**
- Modify: `packages/pipeline/src/stages/screenSheet.ts`
- Modify: `packages/pipeline/src/stages/screen.ts`
- Test: `packages/pipeline/src/stages/screenSheet.test.ts`, `packages/pipeline/src/stages/screen.test.ts`

**Interfaces:**
- Consumes: `ScopedDrugRole` (Task 1).
- Produces: `interface ScreenScope { drug_roles: readonly ScopedDrugRole[] }`, `applyScreenSheet(observations, scope?: ScreenScope)`, `ScreenStudiesParams.scope?: ScreenScope`.

The scope applies after rows S-01…S-05, so exclusions for notices, animal work and absent drugs keep their own reasons, and an `unclear` drug_role is parked by S-03 before S-08 is reached. It runs after the model call on persisted observations, so cached screening results stay valid.

- [ ] **Step 1: Write the failing sheet tests** — append inside `describe("applyScreenSheet", …)` in `screenSheet.test.ts`

```ts
  describe("drug-role scope (S-08)", () => {
    const comparatorScope = { drug_roles: ["comparator", "one_arm_of_many"] } as const;

    it("excludes a record whose drug role is outside the scope, naming the role and the scope", () => {
      const verdict = applyScreenSheet({ ...base, drug_role: "intervention" }, comparatorScope);
      expect(verdict).toEqual({
        outcome: "exclude",
        rule: "S-08",
        reason: "S-08: drug role intervention outside run scope (comparator, one_arm_of_many)",
      });
    });

    it("includes a record whose drug role is in scope", () => {
      expect(applyScreenSheet({ ...base, drug_role: "comparator" }, comparatorScope).rule).toBe("S-99");
    });

    it("parks an unclear drug role for review instead of excluding it on scope", () => {
      const verdict = applyScreenSheet({ ...base, drug_role: "unclear" }, comparatorScope);
      expect(verdict.outcome).toBe("review");
      expect(verdict.rule).toBe("S-07");
    });

    it("lets the earlier rows keep their own reasons on a scoped run", () => {
      expect(applyScreenSheet({ ...base, human_subjects: "no", drug_role: "intervention" }, comparatorScope).rule).toBe("S-02");
    });

    it("treats an empty scope as no scope", () => {
      expect(applyScreenSheet({ ...base, drug_role: "intervention" }, { drug_roles: [] }).rule).toBe("S-99");
    });

    it("keeps the longest possible S-08 reason within the 120-char provenance limit", () => {
      const verdict = applyScreenSheet(
        { ...base, drug_role: "one_arm_of_many" },
        { drug_roles: ["intervention", "comparator", "switched_from", "switched_to"] },
      );
      expect(verdict.rule).toBe("S-08");
      expect(verdict.reason.length).toBeLessThanOrEqual(120);
    });
  });
```

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm --filter @egm/pipeline exec vitest run src/stages/screenSheet.test.ts`
Expected: FAIL — S-08 cases return `S-99`.

- [ ] **Step 3: Implement in `screenSheet.ts`**

Change the import and bump the version:

```ts
import type { ScopedDrugRole, ScreenObservations } from "@egm/shared";

export const SCREEN_SHEET_VERSION = "screen-sheet.provisional.1";
```

Below the `UNCLEAR_ID` constant, add:

```ts
/** A run's drug-role scope (ADR-027). Not a SCREEN_SHEET row because it is per-run input, not
 * sheet content; it is evaluated after every sheet row, so S-01..S-05 keep their reasons and an
 * unclear drug_role has already been parked by S-03. */
export interface ScreenScope {
  drug_roles: readonly ScopedDrugRole[];
}
const SCOPE_ID = "S-08";
```

Replace `applyScreenSheet` with:

```ts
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
```

- [ ] **Step 4: Run the sheet tests**

Run: `pnpm --filter @egm/pipeline exec vitest run src/stages/screenSheet.test.ts`
Expected: PASS.

- [ ] **Step 5: Write the failing stage test** — append inside `describe("screenStudies", …)` in `screen.test.ts`

```ts
  it("applies the run's drug-role scope to the model's observations", async () => {
    const [a, b] = [studies20[0]!, studies20[1]!];
    const fake = createFakeAnthropicClient([
      {
        text: JSON.stringify({
          observations: [screenObservation(a.id, { drug_role: "comparator" }), screenObservation(b.id, { drug_role: "intervention" })],
        }),
      },
    ]);
    const client = createModelClient({ anthropic: fake, model: "test-model" });

    const result = await screenStudies({
      studies: [a, b],
      synonyms: ["ustekinumab"],
      taxonomy: taxonomyV1,
      client,
      batchSize: 5,
      concurrency: 1,
      scope: { drug_roles: ["comparator"] },
    });

    const byId = new Map(result.studies.map((s) => [s.id, s]));
    expect(byId.get(a.id)!.screen).toMatchObject({ include: true, rule: "S-99" });
    expect(byId.get(b.id)!.screen).toMatchObject({ include: false, rule: "S-08" });
    // The observation is kept, so the verdict can be re-derived under a different scope.
    expect(byId.get(b.id)!.screen!.observations!.drug_role).toBe("intervention");
    expect(result.sheet_version).toBe("screen-sheet.provisional.1");
  });
```

- [ ] **Step 6: Run to verify it fails**

Run: `pnpm --filter @egm/pipeline exec vitest run src/stages/screen.test.ts -t "drug-role scope"`
Expected: FAIL — `scope` is not a known param (typecheck) or `b` is included via S-99.

- [ ] **Step 7: Thread `scope` through `screen.ts`**

Import: `import { applyScreenSheet, SCREEN_SHEET_VERSION, type ScreenScope } from "./screenSheet.js";`

In `ScreenStudiesParams`, add:

```ts
  /** The run's drug-role scope (ADR-027). Applied by the sheet after the model call. */
  scope?: ScreenScope;
```

In `interface ProcessBatchCtx`, add `scope: ScreenScope | undefined;`.

In `screenStudies`, in the `processBatch(batch, { … })` call, add `scope: params.scope,` next to `cache,`.

In the decision loop, change `const verdict = applyScreenSheet(observations);` to `const verdict = applyScreenSheet(observations, ctx.scope);`. If the loop reads fields from a destructured `ctx`, add `scope` to that destructuring instead. Any recursive `processBatch` call for split-and-retry must pass the same `ctx` object; check it does.

- [ ] **Step 8: Run the stage tests and typecheck**

Run: `pnpm --filter @egm/pipeline exec vitest run src/stages && pnpm --filter @egm/pipeline typecheck`
Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git add packages/pipeline/src/stages/screenSheet.ts packages/pipeline/src/stages/screenSheet.test.ts packages/pipeline/src/stages/screen.ts packages/pipeline/src/stages/screen.test.ts
git commit -m "screen: drug-role scope as sheet row S-08 (ADR-027)"
```

---

### Task 4: Search with outcome vocabulary, only for rows that apply

**Files:**
- Modify: `packages/shared/src/types.ts` (`TaxonomyOutcome`)
- Modify: `packages/shared/src/taxonomy.ts`
- Modify: `taxonomy/taxonomy_v1.json`
- Modify: `packages/pipeline/src/orchestrator/runPipeline.ts` (query builder only — wiring is Task 6)
- Test: `packages/shared/src/taxonomy.test.ts`, `packages/pipeline/src/orchestrator/queries.test.ts` (create)

**Interfaces:**
- Produces: `TaxonomyOutcome.search_terms?: string`; exported `outcomeSearchClause(o: TaxonomyOutcome): string` and `buildQueriesForSubject(clause: string, taxonomy: Taxonomy, subject: TaxonomySubject): RetrievalQuery[]` from `runPipeline.ts`.

**Cost note, put this in ADR-029 (Task 9):** real vocabulary will match thousands of records per query, so each PubMed query will hit the 300 cap. With 6 applicable rows in groups of 2, a tamoxifen run becomes 3 PubMed queries plus 1 ClinicalTrials.gov query, up to ~1,200 candidates before dedup, against 563 today. Screening time and cost roughly double. `OUTCOME_GROUP_SIZE` stays at 2; EGM-39 (cap sweep against the gold set) is where to tune it.

- [ ] **Step 1: Write the failing loader test** — append to `packages/shared/src/taxonomy.test.ts`, using that file's existing minimal-valid-taxonomy builder (look for the helper the other `loadTaxonomy` tests use and reuse it)

```ts
  it("loads an outcome's optional search_terms verbatim and leaves it absent when not authored", () => {
    const doc = /* the file's minimal valid taxonomy object */ structuredClone(MINIMAL);
    doc.outcomes[0].search_terms = '"Treatment Outcome"[MeSH] OR efficacy[tiab]';
    const t = loadTaxonomy(doc);
    expect(t.outcomes[0]!.search_terms).toBe('"Treatment Outcome"[MeSH] OR efficacy[tiab]');
    expect("search_terms" in t.outcomes[1]!).toBe(false);
  });

  it("rejects an empty search_terms string, naming the row", () => {
    const doc = structuredClone(MINIMAL);
    doc.outcomes[0].search_terms = "  ";
    expect(() => loadTaxonomy(doc)).toThrow(/search_terms/);
  });
```

If the file has no shared minimal fixture, define `MINIMAL` at the top of the new `describe` with two outcomes (`applies_to: "all"`), one design listed in `gap_rules.primary_evidence_columns`, and `non_suppressing_columns: []`.

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm --filter @egm/shared exec vitest run src/taxonomy.test.ts`
Expected: FAIL — `search_terms` is dropped by the loader.

- [ ] **Step 3: Implement the loader field**

`types.ts`, in `TaxonomyOutcome` after `boundary`:

```ts
  /** PubMed clause for this row's retrieval query (ADR-029), e.g. `"Quality of Life"[MeSH] OR
   * "patient-reported"[tiab]`. Absent → the label is searched as a quoted phrase. Domain-owned. */
  search_terms?: string;
```

`taxonomy.ts`, in `outcomeSchema` add `search_terms: nonEmpty("search_terms").optional(),`, and in `toOutcome` add:

```ts
  if (raw.search_terms !== undefined) out.search_terms = raw.search_terms;
```

Run: `pnpm --filter @egm/shared exec vitest run src/taxonomy.test.ts` → PASS.

- [ ] **Step 4: Author provisional terms in `taxonomy/taxonomy_v1.json`**

Add a top-level key after `"notes"`:

```json
  "search_terms_status": "provisional — builder-drafted PubMed clauses (MeSH + title/abstract), awaiting the domain partner's red-line like the definitions. They change retrieval with no code change (ADR-029).",
```

Add `search_terms` to each outcome object, after `"label"`:

| code | `search_terms` (JSON-escape the quotes) |
|---|---|
| EFF | `"Treatment Outcome"[MeSH] OR effectiveness[tiab] OR efficacy[tiab] OR "response rate"[tiab] OR remission[tiab] OR survival[tiab]` |
| PER | `"Medication Adherence"[MeSH] OR adherence[tiab] OR persistence[tiab] OR "treatment discontinuation"[tiab]` |
| SWB | `"Drug Substitution"[MeSH] OR switch*[tiab] OR "switch-back"[tiab]` |
| SAF | `"Drug-Related Side Effects and Adverse Reactions"[MeSH] OR "adverse event*"[tiab] OR safety[tiab] OR toxicity[tiab]` |
| IMM | `immunogenicity[tiab] OR "anti-drug antibod*"[tiab] OR "Antibodies, Neutralizing"[MeSH]` |
| HCRU | `"Health Services/utilization"[MeSH] OR "Hospitalization"[MeSH] OR "resource utilization"[tiab] OR "health care utilization"[tiab]` |
| COST | `"Costs and Cost Analysis"[MeSH] OR cost*[tiab] OR "Cost-Benefit Analysis"[MeSH]` |
| PRO | `"Quality of Life"[MeSH] OR "Patient Reported Outcome Measures"[MeSH] OR "quality of life"[tiab] OR "patient-reported"[tiab]` |

Then check each clause against PubMed's own parse before committing. For each, run in a browser: `https://pubmed.ncbi.nlm.nih.gov/?term=tamoxifen+AND+(<clause>)` and open *Advanced → History and Search Details*. The translation must show every MeSH term as `[MeSH Terms]`. A term PubMed does not recognise falls back to loose words, so read the translation, not just the count. Fix or drop any clause that does not translate.

Validate the file: `pnpm --filter @egm/shared exec vitest run` (loads v1) → PASS.

- [ ] **Step 5: Write the failing query-builder test** — `packages/pipeline/src/orchestrator/queries.test.ts`

```ts
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadTaxonomy, type Taxonomy } from "@egm/shared";
import { buildQueriesForSubject, outcomeSearchClause } from "./runPipeline.js";

const v1: Taxonomy = loadTaxonomy(
  JSON.parse(readFileSync(fileURLToPath(new URL("../../../../taxonomy/taxonomy_v1.json", import.meta.url)), "utf8")),
);
const CLAUSE = '("tamoxifen")';

describe("buildQueriesForSubject", () => {
  it("searches each applicable row by its authored vocabulary, never its label as a phrase", () => {
    const qs = buildQueriesForSubject(CLAUSE, v1, { modality: "biosimilar", has_substitutable_alternative: true });
    const pubmed = qs.filter((q) => q.source === "pubmed");
    expect(pubmed).toHaveLength(4); // 8 rows / OUTCOME_GROUP_SIZE 2
    expect(pubmed[0]!.query_string).toContain('"Treatment Outcome"[MeSH]');
    expect(pubmed.some((q) => q.query_string.includes('"Clinical effectiveness"'))).toBe(false);
    expect(qs.filter((q) => q.source === "clinicaltrials.gov")).toEqual([{ source: "clinicaltrials.gov", query_string: CLAUSE }]);
  });

  it("does not search rows the subject suppresses", () => {
    const qs = buildQueriesForSubject(CLAUSE, v1, {});
    const all = qs.map((q) => q.query_string).join(" ");
    expect(all).not.toMatch(/immunogenicity/i);
    expect(all).not.toContain('"Drug Substitution"[MeSH]');
    expect(qs.filter((q) => q.source === "pubmed")).toHaveLength(3); // 6 applicable rows / 2
  });

  it("falls back to the label as a quoted phrase for a row with no search_terms", () => {
    const row = { code: "X", label: "Something new", definition: "d", applies_to: "all" as const };
    expect(outcomeSearchClause(row)).toBe('"Something new"');
    expect(outcomeSearchClause({ ...row, search_terms: "a[tiab] OR b[tiab]" })).toBe("(a[tiab] OR b[tiab])");
  });
});
```

- [ ] **Step 6: Run to verify it fails**

Run: `pnpm --filter @egm/pipeline exec vitest run src/orchestrator/queries.test.ts`
Expected: FAIL — `buildQueriesForSubject` is not exported / takes no subject.

- [ ] **Step 7: Implement in `runPipeline.ts`**

Extend the shared import: `import { applicableOutcomes, buildMatrix, type TaxonomySubject } from "@egm/shared";` and add `TaxonomyOutcome` to the `import type { … } from "@egm/shared"` list.

Replace `buildQueriesForSubject` with:

```ts
/** A row's PubMed clause (ADR-029): its authored `search_terms`, or — for a row nobody has
 * authored terms for yet — its label as a quoted phrase, which is what every row used before. */
export function outcomeSearchClause(outcome: TaxonomyOutcome): string {
  return outcome.search_terms !== undefined ? `(${outcome.search_terms})` : `"${outcome.label}"`;
}

/** Builds this subject's deterministic PubMed queries (base clause AND outcome-clause group)
 * plus one ClinicalTrials.gov query (base clause alone). Only rows that apply to the subject are
 * searched: a suppressed row has no cell to fill, so its records would only cost screening. */
export function buildQueriesForSubject(clause: string, taxonomy: Taxonomy, subject: TaxonomySubject): RetrievalQuery[] {
  const groups = chunkArray(applicableOutcomes(taxonomy, subject).map(outcomeSearchClause), OUTCOME_GROUP_SIZE);
  const pubmed: RetrievalQuery[] = groups.map((clauses) => ({
    source: "pubmed" as const,
    query_string: `${clause} AND (${clauses.join(" OR ")})`,
  }));
  const ctgov: RetrievalQuery = { source: "clinicaltrials.gov" as const, query_string: clause };
  return [...pubmed, ctgov];
}
```

Temporarily update the one call site so the file compiles: `buildQueriesForSubject(clause, deps.taxonomy, M1_TAXONOMY_SUBJECT)`. Task 6 replaces it.

- [ ] **Step 8: Run the tests**

Run: `pnpm --filter @egm/pipeline exec vitest run src/orchestrator && pnpm --filter @egm/pipeline typecheck`
Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git add packages/shared/src/types.ts packages/shared/src/taxonomy.ts packages/shared/src/taxonomy.test.ts taxonomy/taxonomy_v1.json packages/pipeline/src/orchestrator/runPipeline.ts packages/pipeline/src/orchestrator/queries.test.ts
git commit -m "retrieval: search rows by authored PubMed vocabulary, only rows that apply (ADR-029)"
```

---

### Task 5: Count retrieval shortfall in the evidence base

**Files:**
- Modify: `packages/shared/src/retrievalCoverage.ts`
- Modify: `packages/pipeline/src/stages/synthesize.ts`
- Test: `packages/shared/src/retrievalCoverage.test.ts`, `packages/pipeline/src/stages/synthesize.test.ts`

**Interfaces:**
- Consumes: `retrievalCoverage(q)` (exists).
- Produces: `interface RetrievalShortfall { capped_queries: number; beyond_cap_count: number; unread_count: number }`, `summarizeRetrieval(queries: readonly ExecutedQuery[]): RetrievalShortfall | undefined`, `EvidenceBase.retrieval?: RetrievalShortfall`.

The narrative-suppression threshold (`MAX_UNSCREENED_SHARE_FOR_NARRATIVES`) stays screening-only. The cap is a deliberate, logged input (ADR-026), so it qualifies absence language but never withholds narratives. With a 300 cap, the drug-only ClinicalTrials.gov query will be capped for most drugs, so most runs will now read INCOMPLETE. That is the correct outcome.

- [ ] **Step 1: Write the failing summary test** — append to `packages/shared/src/retrievalCoverage.test.ts`

```ts
import { summarizeRetrieval } from "./retrievalCoverage";

describe("summarizeRetrieval", () => {
  const at = "2026-10-11T00:00:00.000Z";

  it("sums capped queries, records past the cap, and unread records separately", () => {
    expect(
      summarizeRetrieval([
        { source: "pubmed", query_string: "a", hit_count: 230, fetched_count: 230, cap: 300, executed_at: at },
        { source: "clinicaltrials.gov", query_string: "b", hit_count: 808, fetched_count: 300, cap: 300, executed_at: at },
        { source: "pubmed", query_string: "c", hit_count: 29, fetched_count: 27, cap: 300, executed_at: at },
      ]),
    ).toEqual({ capped_queries: 1, beyond_cap_count: 508, unread_count: 2 });
  });

  it("reports nothing short when every matched record was fetched", () => {
    expect(summarizeRetrieval([{ source: "pubmed", query_string: "a", hit_count: 3, fetched_count: 3, cap: 300, executed_at: at }]))
      .toEqual({ capped_queries: 0, beyond_cap_count: 0, unread_count: 0 });
  });

  it("is unknown, not zero, when any query predates fetched_count", () => {
    expect(summarizeRetrieval([{ source: "pubmed", query_string: "a", hit_count: 3, executed_at: at }])).toBeUndefined();
    expect(summarizeRetrieval([])).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm --filter @egm/shared exec vitest run src/retrievalCoverage.test.ts`
Expected: FAIL — `summarizeRetrieval` is not exported.

- [ ] **Step 3: Implement** — append to `packages/shared/src/retrievalCoverage.ts`

```ts
/** A whole run's retrieval shortfall, for the evidence base every absence claim is scoped to.
 * Capped and unread stay separate counts for the same reason they do per query (FM-7). */
export interface RetrievalShortfall {
  /** Queries whose source matched more records than the per-query cap. */
  capped_queries: number;
  /** Matched records past the cap, summed over capped queries. Queries overlap, so this is an
   * upper bound on distinct records, and is worded as one wherever it is shown. */
  beyond_cap_count: number;
  /** Matched records inside the cap that could not be read into a Study. */
  unread_count: number;
}

/** Undefined when any query predates `fetched_count` (or there are none): an unknown shortfall
 * is not a zero one. */
export function summarizeRetrieval(queries: readonly ExecutedQuery[]): RetrievalShortfall | undefined {
  if (queries.length === 0) return undefined;
  const out: RetrievalShortfall = { capped_queries: 0, beyond_cap_count: 0, unread_count: 0 };
  for (const q of queries) {
    if (q.fetched_count === undefined) return undefined;
    const { capped, unread } = retrievalCoverage(q);
    if (capped) {
      out.capped_queries += 1;
      out.beyond_cap_count += q.hit_count - (q.cap ?? q.hit_count);
    }
    out.unread_count += unread;
  }
  return out;
}
```

Run: `pnpm --filter @egm/shared exec vitest run src/retrievalCoverage.test.ts` → PASS.

- [ ] **Step 4: Write the failing synthesis tests** — in `synthesize.test.ts`, inside `describe("evidence base completeness", …)`.

Replace the existing COMPLETE test with:

```ts
    it("marks the prompt COMPLETE only when retrieval was whole and every retrieved candidate was screened", async () => {
      const fake = createFakeAnthropicClient([threeGaps]);
      const client = createModelClient({ anthropic: fake, model: "test-model" });

      await synthesize({
        matrix, studies, taxonomy: taxonomyV1, client,
        evidenceBase: { ...evidenceBase(0), retrieval: { capped_queries: 0, beyond_cap_count: 0, unread_count: 0 } },
      });

      const sentUser = String(fake.calls[0]!.messages[0]!.content);
      expect(sentUser).toContain("COMPLETE — every matched record was retrieved and every retrieved record was screened");
      expect(sentUser).not.toContain("INCOMPLETE —");
      expect(sentUser).not.toContain("UNREPORTED —");
    });
```

Add:

```ts
    it("marks the prompt INCOMPLETE when retrieval was capped, even though every retrieved record was screened", async () => {
      const fake = createFakeAnthropicClient([threeGaps]);
      const client = createModelClient({ anthropic: fake, model: "test-model" });

      // The tamoxifen run's shape: ClinicalTrials.gov matched 808, the cap fetched 300.
      const result = await synthesize({
        matrix, studies, taxonomy: taxonomyV1, client,
        evidenceBase: { ...evidenceBase(0), retrieval: { capped_queries: 1, beyond_cap_count: 508, unread_count: 0 } },
      });

      const sentUser = String(fake.calls[0]!.messages[0]!.content);
      expect(sentUser).toContain("INCOMPLETE — every retrieved record was screened, but not every matched record was retrieved");
      expect(sentUser).toContain("up to 508 matched records");
      expect(sentUser).not.toMatch(/screening batch failed/);
      // A cap qualifies absence language; it never withholds the narratives.
      expect(result.gaps).toHaveLength(3);
      expect(result.skip_reason).toBeUndefined();
    });

    it("marks the prompt UNREPORTED, never COMPLETE, when retrieval coverage is unknown", async () => {
      const fake = createFakeAnthropicClient([threeGaps]);
      const client = createModelClient({ anthropic: fake, model: "test-model" });

      await synthesize({ matrix, studies, taxonomy: taxonomyV1, client, evidenceBase: evidenceBase(0) });

      const sentUser = String(fake.calls[0]!.messages[0]!.content);
      expect(sentUser).toContain("UNREPORTED — every retrieved record was screened, but retrieval coverage was not reported");
      expect(sentUser).not.toContain("COMPLETE — every matched");
    });

    it("names both shortfalls when screening and retrieval were both short", async () => {
      const fake = createFakeAnthropicClient([threeGaps]);
      const client = createModelClient({ anthropic: fake, model: "test-model" });

      await synthesize({
        matrix, studies, taxonomy: taxonomyV1, client,
        evidenceBase: { ...evidenceBase(AT_THRESHOLD), retrieval: { capped_queries: 2, beyond_cap_count: 40, unread_count: 3 } },
      });

      const sentUser = String(fake.calls[0]!.messages[0]!.content);
      expect(sentUser).toMatch(/never\s+screened/);
      expect(sentUser).toContain("2 queries matched more records than the retrieval cap");
      expect(sentUser).toContain("3 matched records could not be read from the source");
    });
```

- [ ] **Step 5: Run to verify they fail**

Run: `pnpm --filter @egm/pipeline exec vitest run src/stages/synthesize.test.ts`
Expected: FAIL — `retrieval` is not on `EvidenceBase`; the strings don't match.

- [ ] **Step 6: Implement in `synthesize.ts`**

Import: `import type { GapNarrative, Matrix, MatrixCell, RetrievalShortfall, Study, Taxonomy } from "@egm/shared";`

In `EvidenceBase`, after `unscreened_count`:

```ts
  /** What retrieval left behind before screening began (ADR-026). Absent → unknown, which can
   * never render COMPLETE. Qualifies absence language; never suppresses narratives — the cap is a
   * deliberate, logged input, not a failure. */
  retrieval?: RetrievalShortfall;
```

Above `renderEvidenceBase`, add:

```ts
function retrievalShort(r: RetrievalShortfall | undefined): boolean {
  return r !== undefined && (r.capped_queries > 0 || r.unread_count > 0);
}

function renderRetrieval(r: RetrievalShortfall): string {
  const parts: string[] = [];
  if (r.capped_queries > 0) {
    parts.push(
      `${r.capped_queries} quer${r.capped_queries === 1 ? "y" : "ies"} matched more records than the retrieval cap, ` +
        `leaving up to ${r.beyond_cap_count} matched records never retrieved`,
    );
  }
  if (r.unread_count > 0) {
    parts.push(`${r.unread_count} matched record${r.unread_count === 1 ? "" : "s"} could not be read from the source`);
  }
  return `Retrieval stopped short: ${parts.join("; ")}. Nobody has read those records either.`;
}
```

Replace the body of `renderEvidenceBase` after the `base === undefined` branch with:

```ts
  const share = unscreenedShare(base);
  const pct = Math.round(share * 100);
  const counts =
    `${base.candidates_count} candidate record${base.candidates_count === 1 ? "" : "s"} were retrieved: ` +
    `${base.included_count} screened in and counted toward the map, ` +
    `${base.parked_count} parked for human review, ` +
    `${base.unscreened_count} never screened at all.`;
  const retrievalLine = base.retrieval !== undefined && retrievalShort(base.retrieval) ? [renderRetrieval(base.retrieval)] : [];
  if (base.unscreened_count > 0) {
    return [
      `INCOMPLETE — ${base.unscreened_count} of ${base.candidates_count} candidate records (${pct}%) were never`,
      "screened, because their screening batch failed. Nobody has read them, so nothing in this map",
      "can speak for them.",
      counts,
      ...retrievalLine,
    ].join("\n");
  }
  if (retrievalLine.length > 0) {
    return [
      "INCOMPLETE — every retrieved record was screened, but not every matched record was retrieved.",
      ...retrievalLine,
      counts,
    ].join("\n");
  }
  if (base.retrieval === undefined) {
    return [
      "UNREPORTED — every retrieved record was screened, but retrieval coverage was not reported,",
      "so how much the sources matched beyond what was retrieved is unknown. Treat it as incomplete.",
      counts,
    ].join("\n");
  }
  return `COMPLETE — every matched record was retrieved and every retrieved record was screened. ${counts}`;
```

Update the `renderEvidenceBase` doc comment: the verdict now covers retrieval as well as screening.

The prompt (`synthesize.v3.md`) is unchanged. It already branches on the leading verdict word, and "qualified to the corpus that was screened" is the right wording for either shortfall. Don't bump the prompt version.

- [ ] **Step 7: Run the tests**

Run: `pnpm --filter @egm/shared exec vitest run && pnpm --filter @egm/pipeline exec vitest run src/stages/synthesize.test.ts && pnpm --filter @egm/pipeline typecheck`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add packages/shared/src/retrievalCoverage.ts packages/shared/src/retrievalCoverage.test.ts packages/pipeline/src/stages/synthesize.ts packages/pipeline/src/stages/synthesize.test.ts
git commit -m "synthesize: a capped or unreported retrieval is never a COMPLETE evidence base"
```

---

### Task 6: Wire subject, scope and retrieval shortfall through the orchestrator

**Files:**
- Modify: `packages/pipeline/src/orchestrator/runPipeline.ts`
- Modify: `packages/pipeline/package.json`
- Modify: `apps/api/src/__tests__/provenance.test.ts`
- Test: `packages/pipeline/src/orchestrator/runPipeline.test.ts`

**Interfaces:**
- Consumes: `resolveSubject` (Task 2), `ScreenStudiesParams.scope` (Task 3), `buildQueriesForSubject(clause, taxonomy, subject)` (Task 4), `summarizeRetrieval` + `EvidenceBase.retrieval` (Task 5), `subjectForRun`/`toTaxonomySubject`/`RunSubject` (Task 1).
- Produces: `MapRun.taxonomy_subject` set on every run; `M1_TAXONOMY_SUBJECT` removed from `@egm/pipeline`.

- [ ] **Step 1: Write the failing orchestrator test** — append inside `describe("runPipeline", …)` in `runPipeline.test.ts`. It reuses the first test's fixtures and mocks, so copy that test's setup lines (the fixture reads, `fetchMock`, `http`, `cache`, `taxonomy`, `fixture`) into the new test body verbatim, then:

```ts
  it("records the resolved subject and screens by the run's drug-role scope", async () => {
    // ...setup copied from the first test: esearch/efetch/ctgov fixtures, fetchMock, http, cache,
    // taxonomy (tiny), fixture...

    const studyIds = ["30000001", "30000002", "30000003", "NCT05000001", "NCT05000002"];
    const outOfScope = "30000003";
    const inScope = studyIds.filter((id) => id !== outOfScope);
    const screenResponse = {
      text: JSON.stringify({
        observations: studyIds.map((id) => screenObservation(id, { drug_role: id === outOfScope ? "intervention" : "comparator" })),
      }),
    };
    const classifyResponse = {
      text: JSON.stringify({
        classifications: inScope.map((id) => ({ id, d: "DESIGN_A", o: ["OUT1"], pop: "adult", geo: "US", ind: "psoriatic arthritis" })),
      }),
    };
    const synthesizeResponse = { text: JSON.stringify({ gaps: [{ q: "q1", why: "w1", d: "d1" }, { q: "q2", why: "w2", d: "d2" }] }) };
    const fakeAnthropic = createFakeAnthropicClient([screenResponse, classifyResponse, synthesizeResponse]);
    const modelClient = createModelClient({ anthropic: fakeAnthropic, model: "fake-model" });

    const run = await runPipeline(
      { subjects: ["ustekinumab"], drug_roles: ["comparator"] },
      { http, cache, modelClient, taxonomy, fixture, pubmedConfig, now: () => Date.parse("2026-09-07T12:00:00.000Z"), idGen: () => "run_scope" },
    );

    expect(run.taxonomy_subject).toMatchObject({ modality: "biosimilar", has_substitutable_alternative: true });
    expect(run.taxonomy_subject!.basis).toMatch(/biosimilar names/);
    const excluded = run.studies.find((s) => s.id === outOfScope)!;
    expect(excluded.screen).toMatchObject({ include: false, rule: "S-08" });
    expect(run.included_count).toBe(4);
    // The synthesis prompt was told how complete retrieval was, not left to assume it.
    const synthUser = String(fakeAnthropic.calls[2]!.messages[0]!.content);
    expect(synthUser).toMatch(/^(COMPLETE|INCOMPLETE|UNREPORTED) —/m);
    expect(synthUser).not.toContain("COMPLETE — every retrieved record was screened.");
  });
```

If the first test's setup is long enough that copying it twice hurts readability, extract it into a `async function setupFakeSources(dir: string)` at the top of the file that returns `{ http, cache, taxonomy, fixture }`, and use it in both tests. That is the only refactor allowed here.

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm --filter @egm/pipeline exec vitest run src/orchestrator/runPipeline.test.ts -t "drug-role scope"`
Expected: FAIL — `taxonomy_subject` undefined; record `30000003` included.

- [ ] **Step 3: Wire it in `runPipeline.ts`**

Imports:

```ts
import { buildMatrix, applicableOutcomes, summarizeRetrieval, toTaxonomySubject, type TaxonomySubject } from "@egm/shared";
import { expandDrug, resolveSubject, toPubMedClause, type BiosimilarFixture, type RxNormOptions } from "../synonyms/index.js";
```

Add `RunSubject` and `TaxonomyOutcome` to the `import type { … } from "@egm/shared"` list.

Module header: replace the "taxonomy-applicability subject is hardcoded…" bullet with:

```ts
//   - The taxonomy-applicability subject is resolved per run from the drug's names
//     (synonyms/modality.ts, ADR-028) and recorded on the run as `taxonomy_subject`, so every
//     renderer rebuilds the matrix with the subject it was built with (`subjectForRun`). M1 runs
//     one subject; with several, the first decides and its `basis` says so.
//   - A run may be scoped to drug roles (ADR-027); screening-sheet row S-08 enforces it.
```

Delete the `M1_TAXONOMY_SUBJECT` export and its doc comment.

In the retrieve block: declare `let runSubject: RunSubject;` next to `let synonymTerms: string[];`. Inside the `try`, replace the loop with:

```ts
    const subjects: RunSubject[] = [];
    for (const subjectName of input.subjects) {
      const syn = await expandDrug(subjectName, {
        fixture: deps.fixture,
        ...(deps.rxnorm ? { rxnorm: deps.rxnorm } : {}),
      });
      const subject = resolveSubject(syn);
      subjects.push(subject);
      const clause = toPubMedClause(syn);
      allQueries.push(...buildQueriesForSubject(clause, deps.taxonomy, toTaxonomySubject(subject)));
      allSynonymTerms.push(syn.base, ...syn.generics, ...syn.brands);
    }
    synonymTerms = dedupeCaseInsensitive(allSynonymTerms);
    const first = subjects[0]!;
    runSubject = subjects.length === 1 ? first : { ...first, basis: `${first.basis} (first of ${subjects.length} subjects decides)` };
    run.taxonomy_subject = runSubject;
```

After the retrieve `try/catch`, add `const taxonomySubject: TaxonomySubject = toTaxonomySubject(runSubject);`.

Screen call, add after `taxonomy: deps.taxonomy,`:

```ts
    ...(input.drug_roles !== undefined && input.drug_roles.length > 0 ? { scope: { drug_roles: input.drug_roles } } : {}),
```

Classify call: `subject: taxonomySubject,`. Matrix: `buildMatrix(run.studies, deps.taxonomy, taxonomySubject)`.

Synthesize: directly above `const synthesizeResult = await synthesize({`, add:

```ts
  // What retrieval left behind (ADR-026): a capped query qualifies every absence claim.
  const retrievalShortfall = summarizeRetrieval(run.queries);
```

and in `evidenceBase`, after `unscreened_count`:

```ts
      ...(retrievalShortfall !== undefined ? { retrieval: retrievalShortfall } : {}),
```

`applicableOutcomes` was already added to the shared import in Task 4. Merge it into the import line above rather than importing it twice.

`packages/pipeline/package.json`: `"version": "0.0.1"` → `"version": "0.0.2"`.

- [ ] **Step 4: Fix every other `M1_TAXONOMY_SUBJECT` user in the pipeline package and API tests**

Run: `grep -rn "M1_TAXONOMY_SUBJECT" packages apps scripts | grep -v node_modules`

In `apps/api/src/__tests__/provenance.test.ts`: remove `M1_TAXONOMY_SUBJECT` from the `@egm/pipeline` import, add `subjectForRun` to the `@egm/shared` import, and change both `buildMatrix(…, M1_TAXONOMY_SUBJECT)` calls to `buildMatrix(run.studies, taxonomy, subjectForRun(run))` and `buildMatrix(reloaded.studies, taxonomy, subjectForRun(reloaded))`. That turns the test into proof that the recorded subject survives storage. Web and the analyzer are Tasks 8 and 9; leave them for now (web does not import from `@egm/pipeline`).

- [ ] **Step 5: Run the pipeline and API suites**

Run: `pnpm --filter @egm/pipeline exec vitest run && pnpm --filter @egm/api exec vitest run && pnpm --filter @egm/pipeline typecheck && pnpm --filter @egm/api typecheck`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add packages/pipeline apps/api/src/__tests__/provenance.test.ts
git commit -m "orchestrator: per-run subject, drug-role scope, retrieval shortfall into synthesis"
```

---

### Task 7: Accept `drug_roles` on POST /api/runs

**Files:**
- Modify: `apps/api/src/server.ts`
- Test: `apps/api/src/__tests__/routes.test.ts`

**Interfaces:**
- Consumes: `SCOPED_DRUG_ROLES`, `MapRunInput.drug_roles` (Task 1).

- [ ] **Step 1: Write the failing tests** — append inside `describe("routes", …)`

```ts
  it("passes drug_roles through to the pipeline input", async () => {
    const store = createStore(join(dir, "egm.db"));
    const runPipelineFn = vi.fn(async (input) => fakeDoneRun("ignored", input.subjects));
    app = buildApp({ store, runPipelineFn, hasAnthropicKey: () => true, idGen: () => "run_roles" });

    const res = await app.inject({
      method: "POST",
      url: "/api/runs",
      payload: { drug: "tamoxifen", drug_roles: ["comparator", "one_arm_of_many"] },
    });
    expect(res.statusCode).toBe(202);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(runPipelineFn.mock.calls[0]![0]).toMatchObject({ subjects: ["tamoxifen"], drug_roles: ["comparator", "one_arm_of_many"] });
  });

  it("400s on a drug role the screening sheet already decides on its own", async () => {
    const store = createStore(join(dir, "egm.db"));
    app = buildApp({ store, hasAnthropicKey: () => true });

    const res = await app.inject({ method: "POST", url: "/api/runs", payload: { drug: "tamoxifen", drug_roles: ["absent"] } });
    expect(res.statusCode).toBe(400);
  });
```

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm --filter @egm/api exec vitest run src/__tests__/routes.test.ts -t "drug"`
Expected: FAIL — `drug_roles` is dropped (first test), `absent` accepted (second).

- [ ] **Step 3: Implement in `server.ts`**

Add `SCOPED_DRUG_ROLES` to the `@egm/shared` import. In `bodySchema`, after `analyst_note`:

```ts
    drug_roles: z.array(z.enum(SCOPED_DRUG_ROLES)).min(1).optional(),
```

In `toMapRunInput`, after the `analyst_note` line:

```ts
  if (body.drug_roles !== undefined) input.drug_roles = [...new Set(body.drug_roles)];
```

If `server.ts` keeps a header comment listing the accepted body fields, add `drug_roles` there (ADR-027).

- [ ] **Step 4: Run the API suite**

Run: `pnpm --filter @egm/api exec vitest run && pnpm --filter @egm/api typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/server.ts apps/api/src/__tests__/routes.test.ts
git commit -m "api: accept a drug-role scope on POST /api/runs (ADR-027)"
```

---

### Task 8: Web — Drug role control, recorded subject, ProfileNotice

**Files:**
- Modify: `apps/web/src/components/InputRail.tsx`
- Create: `apps/web/src/components/shell/ProfileNotice.tsx`
- Modify: `apps/web/src/components/shell/AppShell.tsx`
- Delete: `apps/web/src/lib/taxonomySubject.ts`
- Modify: `apps/web/src/api/client.ts` (comment only)
- Test: `apps/web/src/components/__tests__/InputRail.test.tsx`, `apps/web/src/components/__tests__/ProfileNotice.test.tsx` (create)

**Interfaces:**
- Consumes: `MapRunInput.drug_roles`, `RunSubject`, `subjectForRun` (Task 1); `rowApplies` (exists in shared).
- Produces: `ProfileNotice({ taxonomy, subject, drug }: { taxonomy: Taxonomy; subject: RunSubject | undefined; drug: string })`.

Product decision baked in here (change it before executing if you disagree): the **Comparator** preset scopes to `comparator` **and** `one_arm_of_many`. In a two-arm head-to-head trial the screener may tag tamoxifen either way, and wrongly excluding a study manufactures a false gap (FM-3). Free-text **Context** stays a recorded note that never filters, and its copy now says so.

- [ ] **Step 1: Write the failing InputRail tests** — append a new `describe` to `InputRail.test.tsx`

```tsx
describe("InputRail — Drug role scope", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends no drug_roles by default and comparator + one_arm_of_many for the Comparator preset", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(200, PROVIDERS_BODY)));
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    render(<InputRail onSubmit={onSubmit} disabled={false} />);

    await user.type(screen.getByLabelText(/^drug$/i), "tamoxifen");
    await user.click(screen.getByRole("button", { name: /run map/i }));
    expect(onSubmit.mock.calls[0]![0]).toEqual({ subjects: ["tamoxifen"] });

    await user.selectOptions(screen.getByLabelText(/drug role/i), "comparator");
    await user.click(screen.getByRole("button", { name: /run map/i }));
    expect(onSubmit.mock.calls[1]![0]).toEqual({ subjects: ["tamoxifen"], drug_roles: ["comparator", "one_arm_of_many"] });
  });

  it("says that free-text context is recorded but does not filter the map", () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(200, PROVIDERS_BODY)));
    render(<InputRail onSubmit={() => {}} disabled={false} />);
    expect(screen.getByText(/recorded with the run.*does not filter/i)).toBeInTheDocument();
  });
});
```

If `getByLabelText(/^drug$/i)` is ambiguous once "Drug role" exists, use `screen.getByRole("textbox", { name: /^drug$/i })`.

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm --filter @egm/web exec vitest run src/components/__tests__/InputRail.test.tsx`
Expected: FAIL — no "Drug role" control.

- [ ] **Step 3: Implement in `InputRail.tsx`**

Below `const CONTEXT_MAX = 200;`:

```tsx
/** Drug-role presets (ADR-027). Comparator includes one_arm_of_many: in a two-arm head-to-head
 * trial the screener may tag the drug either way, and a wrongly excluded study is a false gap. */
const ROLE_PRESETS = {
  any: undefined,
  intervention: ["intervention"],
  comparator: ["comparator", "one_arm_of_many"],
} as const satisfies Record<string, readonly ScopedDrugRole[] | undefined>;
type RolePreset = keyof typeof ROLE_PRESETS;
```

Change the type import to `import type { MapRunInput, ScopedDrugRole } from "@egm/shared";`.

State: `const [rolePreset, setRolePreset] = useState<RolePreset>("any");`

In `handleSubmit`, after the `analyst_note` line:

```tsx
    const roles = ROLE_PRESETS[rolePreset];
    if (roles !== undefined) input.drug_roles = [...roles];
```

Between the Drug and Context blocks:

```tsx
      <div>
        <label htmlFor="egm-drug-role" className="block text-[10px] uppercase tracking-[.08em] text-muted font-semibold mb-1">
          Drug role
        </label>
        <select
          id="egm-drug-role"
          value={rolePreset}
          onChange={(e) => setRolePreset(e.target.value as RolePreset)}
          disabled={disabled}
          className="w-full border border-line rounded-sm px-2 py-1.5 disabled:opacity-60"
        >
          <option value="any">Any role</option>
          <option value="intervention">Studied drug (intervention)</option>
          <option value="comparator">Comparator (incl. head-to-head arms)</option>
        </select>
        <p className="text-[11px] text-muted mt-1">Records where the drug plays another role are excluded, with the reason shown.</p>
      </div>
```

Change the Context counter line to:

```tsx
          {context.length}/{CONTEXT_MAX} — recorded with the run; does not filter the map. Do not enter patient information.
```

Update the component doc comment to mention the Drug role select (ADR-027). Then run the tests: `pnpm --filter @egm/web exec vitest run src/components/__tests__/InputRail.test.tsx` → PASS. If an existing test matches the old "do not enter patient information" copy exactly, loosen it to `/do not enter patient information/i`.

- [ ] **Step 4: Write the failing ProfileNotice test** — `apps/web/src/components/__tests__/ProfileNotice.test.tsx`

```tsx
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { loadTaxonomy } from "@egm/shared";
import taxonomyJson from "../../__fixtures__/taxonomy_v1.json";
import { ProfileNotice } from "../shell/ProfileNotice";

const taxonomy = loadTaxonomy(taxonomyJson);

describe("ProfileNotice", () => {
  it("names the omitted rows and the reason when the subject suppresses some", () => {
    render(<ProfileNotice taxonomy={taxonomy} drug="tamoxifen" subject={{ basis: "no biologic signal for tamoxifen" }} />);
    const note = screen.getByRole("note");
    expect(note).toHaveTextContent(/Immunogenicity/);
    expect(note).toHaveTextContent(/Switch-back/);
    expect(note).toHaveTextContent(/no biologic signal for tamoxifen/);
    expect(note).toHaveTextContent(/biologics profile/);
  });

  it("renders nothing when every row applies, or for a run stored before subjects were recorded", () => {
    const { container, rerender } = render(
      <ProfileNotice taxonomy={taxonomy} drug="ustekinumab" subject={{ modality: "biosimilar", has_substitutable_alternative: true, basis: "b" }} />,
    );
    expect(container).toBeEmptyDOMElement();
    rerender(<ProfileNotice taxonomy={taxonomy} drug="x" subject={undefined} />);
    expect(container).toBeEmptyDOMElement();
  });
});
```

If JSON imports are not enabled in the web tsconfig, import the taxonomy the way `__fixtures__/demoRun.ts` builds `demoTaxonomy` and use that instead.

- [ ] **Step 5: Run to verify it fails**

Run: `pnpm --filter @egm/web exec vitest run src/components/__tests__/ProfileNotice.test.tsx`
Expected: FAIL — cannot resolve `../shell/ProfileNotice`.

- [ ] **Step 6: Create `apps/web/src/components/shell/ProfileNotice.tsx`**

```tsx
import { rowApplies, toTaxonomySubject, type RunSubject, type Taxonomy } from "@egm/shared";

/**
 * Names the taxonomy rows this run omitted and why (ADR-012, ADR-028). An omitted row is not a
 * gap, but a reader who does not know it was omitted cannot tell the difference, so the matrix
 * never drops a row silently. Renders nothing for a run stored before subjects were recorded:
 * those were built with every v1 row.
 */
export function ProfileNotice({ taxonomy, subject, drug }: { taxonomy: Taxonomy; subject: RunSubject | undefined; drug: string }) {
  if (subject === undefined) return null;
  const omitted = taxonomy.outcomes.filter((o) => !rowApplies(o, toTaxonomySubject(subject)));
  if (omitted.length === 0) return null;
  return (
    <p role="note" className="mx-7 my-3 border-l-2 border-line pl-3 font-sans text-xs text-muted">
      Rows omitted for {drug}: {omitted.map((o) => o.label).join(", ")} — {subject.basis}. Taxonomy {taxonomy.version} is
      a {taxonomy.profile} profile; a profile for other drug classes has not been authored yet.
    </p>
  );
}
```

Run: `pnpm --filter @egm/web exec vitest run src/components/__tests__/ProfileNotice.test.tsx` → PASS.

- [ ] **Step 7: Use the recorded subject in `AppShell.tsx`**

- Replace `import { buildMatrix } from "@egm/shared";` with `import { buildMatrix, subjectForRun } from "@egm/shared";`.
- Delete the `import { M1_TAXONOMY_SUBJECT } from "../../lib/taxonomySubject";` line and add `import { ProfileNotice } from "./ProfileNotice";`.
- Change `liveMatrix` to `const liveMatrix = run ? buildMatrix(run.studies, demoTaxonomy, subjectForRun(run)) : null;`.
- Immediately before the `<footer className="mt-auto border-t …">` element, add:

```tsx
            {run && <ProfileNotice taxonomy={demoTaxonomy} subject={run.taxonomy_subject} drug={run.input.subjects[0] ?? ""} />}
```

Delete `apps/web/src/lib/taxonomySubject.ts`. In `apps/web/src/api/client.ts`, edit the comment that mentions `M1_TAXONOMY_SUBJECT` so it refers to `subjectForRun` in `@egm/shared`.

- [ ] **Step 8: Run the web suite, typecheck and lint**

Run: `pnpm --filter @egm/web exec vitest run && pnpm --filter @egm/web typecheck && pnpm --filter @egm/web lint`
Expected: PASS. If an AppShell or live-run test builds an expected matrix with the old subject, switch it to `subjectForRun(run)`.

- [ ] **Step 9: Commit**

```bash
git add apps/web
git commit -m "web: drug-role scope control, recorded taxonomy subject, omitted-row notice"
```

---

### Task 9: Analyzer, ADRs, full verification

**Files:**
- Modify: `scripts/analyze-run.ts`
- Modify: `docs/05-process/decision-log.md`
- Modify: `docs/01-architecture/retrieval-layer.md` (query generation section)

- [ ] **Step 1: Analyzer reads the recorded subject**

In `scripts/analyze-run.ts`: delete the `M1_SUBJECT` constant and its comment, add `subjectForRun` to the shared import, and change the matrix line to `const matrix = buildMatrix(run.studies ?? [], taxonomy, subjectForRun(run));`. In the "Run" section printout, add a line after `model`:

```ts
  console.log(`subject     ${JSON.stringify(subjectForRun(run))}  — ${run.taxonomy_subject?.basis ?? "legacy (pre-ADR-028)"}`);
```

Match the file's existing column alignment. If it prints the input, also print `scope ${run.input.drug_roles?.join(", ") ?? "any role"}`.

Check it against the stored tamoxifen run (legacy, so subject = biosimilar):
Run: `pnpm analyze-run 94b73e48-3e86-408b-9887-e2a7d78a2e26 | head -20`
Expected: prints the run with `subject {"modality":"biosimilar","has_substitutable_alternative":true} — legacy (pre-ADR-028)`, and the matrix is identical to before this change.

- [ ] **Step 2: Record the decisions** — append to `docs/05-process/decision-log.md`, matching the existing ADR format

```markdown
## ADR-027 · A run can be scoped to drug roles; the scope is a sheet row, not a prompt
**Context:** The tamoxifen run of 2026-10-11 asked for "studies where tamoxifen is the primary
comparator not the intervention". `context` was stored and never read; the screener had already
tagged 100 included records `drug_role: comparator` and nothing used it. **Decision:** an optional
structured `drug_roles` input, enforced by screening-sheet row S-08 after every other row, on the
persisted observations. Free-text `context` stays a recorded note and the UI says it does not
filter. The UI's Comparator preset includes `one_arm_of_many` (FM-3). **Consequences:** no extra
model call and no cache invalidation; a scope change re-derives verdicts from stored
observations. Parsing free text into a scope is deliberately not done: a model-read scope is not
reproducible from the logged input.

## ADR-028 · The taxonomy subject is resolved per run and recorded on the run
**Context:** M1 hardcoded `{ modality: "biosimilar", has_substitutable_alternative: true }`, so a
small molecule rendered Immunogenicity and Switch-back rows; two of the tamoxifen run's three gap
narratives were about them. ADR-012 named per-run drug class as the missing step. **Decision:**
`resolveSubject` uses only names we already hold: FDA-suffixed biosimilar names → biosimilar; a
USAN `-mab`/`-cept` stem → biologic; otherwise unknown, which suppresses every modality- or
substitution-conditioned row. The subject and its `basis` are stored as `MapRun.taxonomy_subject`;
`subjectForRun` rebuilds older runs with the legacy biosimilar subject. The UI names omitted rows.
**Consequences:** M1 biologics are unchanged. Small molecules lose Switch-back until a
small-molecule profile is authored (ADR-012), which is a domain task, not engineering.

## ADR-029 · Outcome rows carry authored PubMed vocabulary; only applicable rows are searched
**Context:** Queries ANDed the drug with row labels as exact phrases ("Clinical effectiveness"
matched 29 tamoxifen records; switch-back/safety 3), so empty cells partly reflected the query.
**Decision:** an optional, domain-owned `search_terms` PubMed clause per taxonomy row (MeSH +
title/abstract), falling back to the label phrase; rows suppressed for the subject are not
searched. v1 terms are builder-drafted and provisional. **Consequences:** most PubMed queries now
reach the 300 cap, roughly doubling candidates and screening cost per run (tamoxifen: up to ~1,200
before dedup vs 563). Tuning the cap and group size is EGM-39's sweep against the gold set.
```

In `docs/01-architecture/retrieval-layer.md`, in the section that describes query generation (search for "outcome label"), replace the label-phrase description with one sentence pointing to ADR-029's `search_terms` and the applicable-rows rule.

- [ ] **Step 3: Full verification**

Run: `pnpm typecheck && pnpm lint && pnpm test && pnpm hygiene`
Expected: all PASS. Report any failure verbatim; do not mark the task done on a red suite.

- [ ] **Step 4: Live check (needs the user's go-ahead — it makes real model calls and costs money)**

Ask first. Then start the dev server and run tamoxifen with Drug role = Comparator, and run `pnpm analyze-run --latest` against the local API (`EGM_API_URL=http://localhost:3001`). Expected:
- `subject {}` with a "no biologic signal" basis; the matrix has no IMM or SWB rows; the UI shows the ProfileNotice.
- PubMed query strings contain `[MeSH]` terms and no quoted row labels.
- S-08 appears in "sheet rows that fired"; included records are only `comparator` / `one_arm_of_many`.
- Gap narratives qualify absence ("among the records screened in this run"), because the ClinicalTrials.gov query is capped.

- [ ] **Step 5: Commit**

```bash
git add scripts/analyze-run.ts docs/05-process/decision-log.md docs/01-architecture/retrieval-layer.md docs/superpowers/plans/2026-10-12-gap-analysis-fixes.md
git commit -m "analyze-run reads the recorded subject; ADR-027..029"
```

---

## Out of scope (follow-up plans)

- Gap-confirmation retrieval: a targeted search per candidate empty cell before it is called a gap.
- Finer facets inside cells (population, comparator, setting) via new classify fields.
- A small-molecule taxonomy profile (domain authoring, ADR-012).
- Full-text retrieval and the abstract-vs-full-text classifier experiment on the 57 PubMed Central papers.
- `packages/eval/src/score.ts` still uses its own `{ has_substitutable_alternative: true }` subject. Moving it to `subjectForRun` changes gold-set scores and should land with an eval re-baseline, not here.
