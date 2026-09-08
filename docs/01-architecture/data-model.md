# Data Model

## Taxonomy (versioned data, Rosalie-owned)

`taxonomy_v1.json` — ratified by the design partner (see ADR-007). Changes from the M0 `v0`:
immunogenicity split out of safety into its own row; everything else held. The file exists at
`taxonomy/taxonomy_v1.json` and moves into the monorepo at scaffold time (EGM-1); this section
is its specification. Structure is ratified; definition *wording* is drafted and pending the
design partner's red-line via `00-product/taxonomy-v1-review-sheet.md`.

- **Outcome domains (rows), 8:** EFF clinical effectiveness · PER persistence/adherence · SWB switch-back/discontinuation · SAF safety (excluding immunogenicity) · IMM immunogenicity · HCRU healthcare resource use · COST costs · PRO patient-reported outcomes/QoL
- **Study designs (columns):** RCT · COH cohort/EHR/registry · CLM claims/database · XS cross-sectional/survey · SLR systematic review/meta-analysis · ECON economic model

Each entry carries `code`, `label`, `definition` (1–3 sentences, injected into classification prompts), `examples[]`, and — for rows — `applies_to` (ADR-012).

**Loader consistency rules** (ruled during build): `gap_rules.primary_evidence_columns` is the
authority and every design's `primary_evidence` flag must agree with it, or the file is rejected;
a `payer_relevant` design must be primary evidence. Superseded records contribute neither count
nor coverage — the superseding paper is canonical. An `applies_to` object with no constraints
applies vacuously; a specified constraint against a silent subject is false, never guessed.

**Rows are not universal.** IMM is meaningless for a small molecule; SWB describes biosimilar
substitution, not generic substitution. A row whose `applies_to` excludes the drug under study
is **suppressed from the matrix, never drawn as empty** — an inapplicable row rendered as empty
cells is a full row of false gaps produced by category error rather than by any retrieval
failure. Taxonomy files are therefore *profiles*; v1 ships the biologics/biosimilar profile.

### v1 review outcomes (design partner, resolved)

- **SWB stays a distinct row**, separate from PER. Switching back to the originator is a
  different clinical event from stopping therapy; non-medical switching is the core question
  the demo case exists to answer.
- **IMM splits out of SAF into its own row.** Immunogenicity (anti-drug antibodies,
  neutralizing antibodies) is the biosimilar-specific concern and is often where the real gap
  sits; inside a general safety row it would hide behind well-studied adverse-event
  literature. SAF's definition must now explicitly exclude immunogenicity endpoints, and
  IMM's must claim them, or classification will split the same study across both rows.
- **No qualitative/mixed-methods column** in v1. Interview and focus-group work on switching
  acceptance is out of scope; XS continues to absorb surveys. Parked as a v2 candidate.
- **ECON stays a distinct column** from the observational designs — a modeled estimate is not
  an observed one. Resolved by ADR-010: a cell filled only by ECON studies still renders as a gap in the
  observational columns — a model is not an observation, and an empty claims cell is a payer gap.
- **SLR never suppresses a gap flag.** A systematic review counts as evidence in the SLR
  column only. Neighboring primary-evidence cells in the same outcome row flag as gaps on
  their own merits, regardless of any SLR in that row — an SLR whose underlying studies are
  all in another population must not make a row read as studied. Matrix gap detection
  therefore ignores the SLR column when evaluating primary-evidence cells.
- **Population must be distinguishable**: pediatric vs adult, and US vs non-US. The mechanism
  (third axis, run-level scope, or per-cell coverage badges) is an open engineering decision
  — see `00-product/open-questions.md` A6. Whatever it becomes, it is a v1 requirement, not a
  later addition: it changes the `Study` record, the gold-set labeling protocol, and gap
  detection.

## Core records

```
Study {
  id, pmid?, doi?, nct_id?,
  title, year, source, source_tier: "indexed"|"trials_registry"|"grey",
  abstract, url,
  screen: { include: bool, reason: string },
  classification: {
    design: DesignCode, outcomes: OutcomeCode[], confidence?: number,
    population: "adult"|"pediatric"|"mixed"|"unclear",      // ADR-009
    geography: "US"|"non-US"|"multinational"|"unclear",
    indication: string | "unclear"                          // ADR-013; run covers all indications
  },
  supersedes?: study_id,
  needs_review: bool
}

MapRun {
  id, created_at, input: { drug, indication, context },
  taxonomy_version, prompt_hashes: {...},
  analyst_note?: string,                     // ADR-015 — free text; default assumes free public data only
  queries: [{ source, query_string, hit_count }],
  candidates_count, included_count,
  studies: Study[],
  gaps: [{ q, why, d }],
  status, timings
}

GoldCase {  // see 02-evaluation/gold-set-spec.md
  id, input, labeled_by, labeled_at, taxonomy_version,
  studies: [{ ref, must_find: bool, design, outcomes[] }],
  true_gaps: [{ outcome, design }],
  notes
}
```

## Matrix as a pure function

`matrix(run, taxonomy) → cells[{outcome, design, count, study_ids[], coverage, flags[]}]` — no stored matrix; always derived, so taxonomy re-versioning or study correction re-renders correctly.

**Gap detection is not `count == 0`.** Two rules layer on top:

1. *Primary-evidence scope (ADR-007, ADR-010).* The taxonomy marks each column
   `primary_evidence: true|false`. Primary: **RCT, COH, CLM, XS**. Non-suppressing: **SLR,
   ECON** — evidence may sit in them, but never prevents a gap flag in the primary-evidence
   cells of that row. A cost row holding three economic models and no claims analysis flags as
   a gap.
   *Payer gap (ADR-010):* an outcome row whose **CLM** cell is empty is additionally labeled a
   payer gap — `gap_type: "payer"` — however much trial or cohort evidence sits beside it. For
   a managed-care reader, claims evidence is the decision-relevant evidence. This is the one
   place the column set is deliberately asymmetric.
2. *Coverage (ADR-009, ADR-013).* `coverage: { adult, pediatric, us, ex_us: bool, indications: string[] }` derived from the classifications of the studies in that cell, compared against the drug's full indication set (sourced from FDA labeling, not from the model). A cell with studies covering only some
   populations is **partial**, a third state between evidence and gap — not silently rounded
   to "filled."

Cell flags: `partial_coverage` (M1), `payer_gap` (M1, row-level, ADR-010), `trial_in_progress` (NCT hits without publications, M3),
`grey_only` (only conference abstracts, M3).

## Persistence

M1: SQLite (single-user, zero ops). M3: Postgres when share links and multi-user arrive. Store raw source API responses (gzipped JSON) for 30 days for eval debugging.
