# Failure Mode Register

Ranked by (reputational damage x likelihood). Each entry: detection + mitigation + owning layer.

Ids are `FM-n` — deliberately not `F-n`, because `F1` elsewhere in this package means the
classification F1 score (see `eval-framework.md`). Cite failure modes as FM-1 … FM-7.

## FM-1 — Confident false gap (CRITICAL)

Tool marks a cell GAP; published studies exist there. User cites it; a reviewer knows the missed papers. **Detection:** gap-claim precision in eval; in production, "report a missed study" affordance on every cell drawer. **Mitigation:** retrieval synonym expansion (EGM-7), multi-query union, grey-lit pass; per-query retrieval cap of 300 relevance-ordered records instead of a single page of 20, with `fetched_count` in provenance and, per query, a "capped" flag and an "N not read" count plus warning lines on the panel, so a reader can tell "no evidence exists" from "the run stopped fetching" from "the run could not read what matched" (EGM-37, ADR-026); NCBI Bookshelf records (HTA reports) read rather than dropped at parse; UI language stays "candidate gap — verify before citing" until eval clears the domain. Layer: retrieval + screening.

## FM-2 — Hallucinated study (CRITICAL, lower likelihood at M1)

A study in a cell that doesn't exist or says something else. Web-search-era risk; drops sharply when records come from PubMed/CTG APIs with real PMIDs. **Detection:** every rendered study must carry a resolvable identifier (PMID/DOI/NCT/URL); eval sparse-case tests over-claiming. **Mitigation:** M1 architecture — LLM classifies fetched records, never generates them. Layer: retrieval design.

## FM-3 — Silent over-exclusion at screening

Legit studies excluded, manufacturing gaps quietly. **Detection:** over-exclusion rate scored separately in eval; provenance panel shows every exclusion + reason so a human can spot-check. **Mitigation:** asymmetric prompt ("when uncertain, include and flag"), `needs_review` bucket. Layer: screening prompt.

## FM-4 — Plausible misclassification

Claims study labeled cohort; PRO outcomes missed when secondary endpoints. Shifts evidence between cells — matrix looks fine, is wrong. **Detection:** per-design confusion matrix; Rosalie's error reviews. **Mitigation:** taxonomy definitions with examples injected from data file; confidence field; low-confidence → `needs_review`. Layer: classification + taxonomy.

## FM-5 — Structured-output truncation/corruption (OBSERVED in M0)

Model hits token cap mid-JSON. **Detection:** schema validation on every LLM response. **Mitigation (shipped in M0.1):** batch sizing with headroom, "complete JSON over completeness" instruction, salvage parser, one re-ask then quarantine. Layer: engineering (see `03-engineering/reliability.md`, ADR-003).

## FM-6 — Stale map presented as current

Map generated in March shown in June; new pubs since. **Detection/mitigation:** run date prominent on share view; re-run diff feature (M3); maps older than 90 days get a staleness banner. Layer: product.

## FM-7 — Misleading error copy (OBSERVED in M0)

Error message blamed "timeouts" for a truncation bug, misdirecting debugging. Rule: error copy names the actual failure class or stays generic — never guesses a specific wrong cause. Layer: frontend convention.
