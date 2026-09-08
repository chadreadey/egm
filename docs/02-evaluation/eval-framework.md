# Evaluation Framework

The eval harness is the product's moat. Everything here is designed so results are honest, repeatable, and quotable ("recall 0.87 against expert-labeled gold sets, n=3 cases").

## What gets measured, per pipeline step

| Step | Metric | Target (draft — ratify with Rosalie) | Why this target |
|---|---|---|---|
| Retrieve | Recall of `must_find` gold studies among candidates | >= 0.90 | Missed-at-retrieval is unrecoverable downstream |
| Screen | F1 vs gold include/exclude; report over-exclusion rate separately | F1 >= 0.85; over-exclusion <= 0.05 | Over-exclusion silently manufactures false gaps |
| Classify | Per-study exact design accuracy; outcome multi-label F1 | design >= 0.85; outcome F1 >= 0.80 | Misclassification moves evidence to wrong cells |
| **Gap claims (composite)** | Precision of "GAP" cells vs `true_gaps` | **>= 0.95** (ratified, ADR-011) | The headline number; a false gap is the reputational failure |
| Synthesize | Expert rating 1–5 on usefulness/feasibility of the 3 narratives | mean >= 4.0 | Subjective by nature; rated, not matched |

**Partial-coverage cells are scored as their own category** (ADR-009), never folded into
"filled" or "gap." Three quantities per case: precision of clean gap claims, precision of
partial-coverage claims (the tool says adult-only; gold says pediatric evidence exists), and
the rate at which a true partial cell was reported as fully studied — the last is the
dangerous one, since it hides a gap behind a filled cell. Population/geography classification
accuracy is reported alongside design accuracy.

Gap-claim precision is the composite that matters most: a cell the tool calls empty when gold says a study exists there. Report it per case *and* pooled, and always alongside the denominator.

**Read 0.95 honestly.** With two gold cases and on the order of 40–90 evaluable gap cells, a
95% target means roughly **two to four false gaps in total** across the whole evaluation. At
that denominator, one additional miss visibly moves the number, and the confidence interval
around it is wide — wide enough that 0.95 measured is not distinguishable from 0.90 true.
Every report of this metric therefore states the raw counts ("2 false gaps in 61 gap cells"),
never the percentage alone. Quoting a bare 95% off this sample size would be exactly the kind
of overclaim the product exists to avoid.

**Over-claiming is unmeasured in v1.** The sparse third gold case was dropped (B2), and it was
the only test of the opposite failure — the tool asserting evidence exists where it does not.
Nothing in the current eval detects it. This must appear in the disclosure line, not just here.

## Harness mechanics

- CLI: `egm eval run --case ustekinumab-crohns --pipeline v1.3` → scores + confusion matrices + a diff report of misses (study title, where it was lost: retrieval / screening / classification).
- Every eval run pins: pipeline version, prompt hashes, taxonomy version, model id, date. Results append to `eval/results.jsonl` — never overwrite; the trend line is the story.
- Variance: LLM steps run 3x per eval; report mean ± range. If range on gap precision exceeds 0.05, that's itself a finding (nondeterminism ticket).
- The diff report is the artifact for error-review sessions with Rosalie: she looks at *misses*, not scores.

## Iteration loop (M2 core activity)

score → categorize misses (retrieval synonym gap / screening criteria too strict / classification definition ambiguity) → fix at the right layer (query expansion vs prompt vs taxonomy definition) → re-run → log in decision journal. Rule: **one change class per iteration** so attribution stays clean.

## What we do NOT claim

No generalization beyond evaluated case types. Three biosimilar/IBD-adjacent gold cases validate that neighborhood, not oncology. The disclosure line in-product: "Validated on N expert-labeled cases in [domains]; treat gaps outside these areas as unverified candidates."
