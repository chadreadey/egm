# Prompt audit, September 14, 2026

Three adversarial auditors, one per prompt family, read the four prompt files, the stage code that fills them, the output schemas, the taxonomy, the matrix and scoring code, and the ADRs that constrain them. Each was told to say "no issue found" where honest, to quote the prompt text behind every finding, and to return a proposed v2 prompt plus synthetic adversarial records. Full reports: [screen-audit.md](screen-audit.md), [classify-audit.md](classify-audit.md), [synthesize-agenda-audit.md](synthesize-agenda-audit.md).

**Headline.** The prompts are structurally thin (no decision order, no examples, no tie-breaks, no data/instruction boundary) and several of them contradict the product's own decisions. Three of the findings would each, on their own, produce false gap claims against the 0.95 precision target, and one of them means the load-bearing product copy "candidate gaps, verify before citing" does not appear in the prompt or the web app at all.

## Ranked by threat to gap-claim precision

| Rank | Finding | Where | What goes wrong | Kind of fix |
|---|---|---|---|---|
| 1 | Screening excludes anything without "original data" | screen F1 | Economic models and trial registrations are screened out, so every ECON and COST cell reads as a gap the classifier could have filled | Prompt (allow-list) |
| 2 | Synthesis must output exactly 3 gaps | synth S1 | With one real candidate the only schema-valid answer is two invented gaps | Schema and code |
| 3 | "Empty, 0 studies" while parked studies are listed | synth S2 | The model asserts absence against a title it was shown; `needs_review` studies are excluded from counts but included in context | Renderer wording and counts |
| 4 | Prompt mandates "no evidence exists" phrasing; "candidate" frame absent from prompt and UI | synth S3 | Unhedged negative claims on a shared screen; contradicts vision.md | Prompt and UI copy |
| 5 | Taxonomy contradicts itself on PER vs SWB | classify F1 | Switch-context discontinuation lands in PER, emptying the demo's core SWB cell | Prompt tie-break now; taxonomy red-line with the partner |
| 6 | Reason capped at 120 characters by the schema | screen F2 | One long reason quarantines a 12-record batch; worse at minimal effort | Prompt (12-word code prefix) and lenient schema |
| 7 | No design precedence when two columns fit | classify F2 | Single-time-point claims become XS (a false payer gap); observed costs become ECON | Prompt (ordered rule) |
| 8 | `multinational` counted as US coverage | classify F4 | A US-authored Nordic registry study hides the US gap ADR-008 exists to show | Code (`matrix.ts`) and a strict definition |
| 9 | No data/instruction boundary in any prompt | screen F3, classify F5, synth S10, agenda A3 | Instruction text inside an abstract can flip a whole batch, and minimal effort makes it worse | Prompt (sentinels plus an explicit rule) |
| 10 | Protocols and registrations fill cells with planned outcomes | classify F7 | An unstarted trial hides a real gap | Prompt (results-only rule) |
| 11 | Retraction notices and errata are included | screen F4 | Empty-abstract recall rule admits them; publication type is dropped upstream | Prompt (notice rule first) and code (pass PublicationType) |
| 12 | Proposed designs include chart review | synth S6 | Violates "no patient-level data, ever" and ADR-015 | Prompt (allowed dataset list) |
| 13 | Salvage returns `ok` without validation on synthesis | synth S7 | A starved single call ships one or two unvalidated cards as "done" | Code |
| 14 | Verbatim-quote check is a substring test | agenda A1 | Two-word fragments and other authors' sentences get attributed | Code and prompt |
| 15 | No uncertainty channel from screening | screen F7 | The disagreement set ADR-024 wants cannot be formed | Prompt (`IN?` code) now; schema later |

Fixed already: the `$`-pattern corruption when batch JSON is spliced into the prompt (screen F12, classify F6), egm commit 558df46 with a regression test.

## Code fixes that carry no model risk (ship first)

1. `matrix.ts`: `multinational` must not count as US coverage (classify F4).
2. Synthesis: `gaps` length equals candidate count; skip the call when there are no candidates (S1); the salvage path must still validate (S7); the renderer emits per-cell counts, the needs_review count, row SLR and ECON counts, coverage booleans, and a scope header (S2, S4, S5, S11).
3. Screening schema: lenient `reason` truncation instead of a hard failure (F2); reject an empty `decisions` array on a non-empty batch (F11); pass PublicationType into the payload (F4); first id wins on duplicates and sets a `review_reason` (F15).
4. Research agenda: plumb `full_text` instead of the hardcoded empty string (A2); sentence-boundary verbatim check (A1); cap `analyst_note` at 500 characters at the API (S10).
5. UI: the gap eyebrow becomes "CANDIDATE GAP, verify before citing" (S3).
6. Docs: reconcile the monorepo and egm-docs decision logs, which diverge at ADR-021 (D1).

## Prompt changes, gated by measurement (ADR-024)

The three v2 prompts are drafted in the reports. None ships on the strength of the audit. The experiment: on the gold set, prompt {v1, v2} by effort {minimal, low}, five repeats each, pinned model snapshot, with the 28 adversarial records (10 screening, 10 classification, 8 synthesis scenarios) as pass/fail gates in every arm. Primary metrics: Lost Evidence (1 − sensitivity) for screening; per-cell false-gap rate on the CLM column and the SWB row for classification; zero absolute-negative phrasing, zero invented studies or numbers, zero patient-level datasets, and zero contradictions with parked titles for synthesis. This is EGM-34 with the audit records added, tracked as EGM-35.

## Partner items for Rosalie

The taxonomy owns three of the findings and only she can settle them: the PER versus SWB boundary (classify F1), the "OPEN, pending review" wording on the COH, IMM, and SAF boundaries that the JSON says is ratified (F12), and what counts as a study "reporting a result" for an outcome (F13).
