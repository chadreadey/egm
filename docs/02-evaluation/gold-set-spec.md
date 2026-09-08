# Gold Set Specification (Rosalie's deliverable)

**Walkthrough for the labeler: `02-evaluation/labeling-workflow.md`. Field-by-field schema: `02-evaluation/gold-set-schema.md`. Fill-in workbook: `02-evaluation/goldcase-template.xlsx` (see its Example tab).** This document covers what to label and why; the schema covers exactly what a labeled case must contain.

Purpose: a hand-labeled ground truth the pipeline is scored against. Designed to be completable in 3–5 focused hours per case using her existing literature knowledge.

## Case selection (2–3 cases)

1. **Her home turf** (required): ustekinumab biosimilar switching in Crohn's/IBD — she has effectively already done this search manually for SPAL. Highest-confidence labels, lowest effort.
2. **Adjacent molecule** (required): adalimumab or infliximab. **Scoped across all indications, not IBD alone** (B1, ADR-013) — these molecules carry ten-plus indications and the switching literature crosses them. A run covers all indications, so the gold case must too. Record `indication` on every labeled study; it is a coverage facet, not a filter. See the effort note below — this scope is what most threatens the delivery date.
3. ~~**Sparse case**~~ — **dropped** (B2). Consequence: nothing in the eval measures over-claiming. Recorded in ADR-011 and required in the product disclosure line.

## Per-case labeling protocol

1. List every study she knows or can find (her own searches, any method) that belongs on the map: **~30 per case** (floor 20, ceiling 40). For each: citation/PMID, `design`, `outcomes[]` per `taxonomy_v1`, **`population: adult|pediatric|mixed` and `geography: US|non-US|multinational`** (per ADR-008 — capture these from the start even though the display mechanism is undecided; adding them later means re-labeling), and a `must_find` flag (true for anything a competent reviewer would fault the tool for missing; false for genuinely obscure items — these score as bonus recall, not penalties).
2. Deliberately include >= 3 studies findable only under a synonym/brand/biosimilar-suffix name (retrieval stress test) and >= 2 conference abstracts (grey-lit test).
3. Mark `true_gaps`: cells she is confident are empty. Where a cell is filled *only* by adult or *only* by non-US evidence, note that — those are the cases the population distinction exists to surface. Confidence rule: only mark a true gap if she'd be willing to state it in a manuscript. Uncertain cells are labeled `unknown` and excluded from gap-precision scoring — honesty over coverage.
4. Note ambiguities (studies that resist classification) — these feed taxonomy v2 and are the most interesting thing the evaluation produces.

## Format & handoff

`goldcase-template.xlsx` — dropdowns enforce every code at entry, so invalid values are hard to type in the first place. A Claude conversation she pastes in also works; builder converts to `GoldCase` JSON and she reviews the conversion once. Label against a *frozen* taxonomy version; if taxonomy changes later, gold sets migrate explicitly.

## Delivery

**Committed date: 29 September 2026** (B7). Everything upstream of M2 is planned against it.

## Effort contract

Case 1 approx 3 hrs (mostly transcription of what she knows). Case 3 dropped.

**Case 2 no longer fits its original estimate.** (Scope is settled; only the labeling budget is in question.) The 4–5 hour figure assumed one indication. Across all indications of adalimumab or infliximab, the candidate literature is several times larger and the original 20–40 study target is not achievable at that scope. This is a live conflict between the B1 scope answer and the B7 date, and it is resolved by capping labeling breadth rather than by extending her hours: label the full indication *range* but not the full indication *depth* — a bounded number of studies per indication, chosen so every indication is represented and the synonym and grey-literature stress tests still fire. Builder pre-labels case 2 as a strawman for her to correct. **Total ask stays under 10 hours**; if it cannot, the scope shrinks, not the date and not her time. The evaluation set is the most valuable artifact in the project — it is what lets anyone else trust the tool. 
