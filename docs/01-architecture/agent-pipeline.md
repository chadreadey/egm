# Agent Pipeline

Four steps, each independently inspectable and independently evaluable. The M0 prototype collapsed steps 1–3 into one model call; M1 separates them because they fail differently and are scored differently.

## Step 1 — Retrieve (deterministic + LLM query generation)

- LLM generates 3–5 boolean query candidates from `{drug, indication, context}` using a query-generation prompt with few-shot examples of good HEOR search strings.
- System executes them against PubMed/CTG (see `retrieval-layer.md`), logs strings verbatim, unions and dedups hits.
- Output: `candidates: Study[]` (metadata + abstract), typically 30–150 records.
- Failure mode: low recall from bad queries. Eval: gold-set retrieval recall.

## Step 2 — Screen (LLM, batched)

- For each candidate: include/exclude against explicit criteria (right drug incl. biosimilar family, right indication, human studies, primary evidence or SLR — exclude editorials, case reports unless safety-relevant, animal/in-vitro).
- Batched 10–15 abstracts per call. Output per record: `{include: bool, reason: string}` — the one-line reason is stored and shown in provenance view.
- Failure modes: over-exclusion (kills recall) and over-inclusion (pollutes matrix). Eval: screening F1 vs gold labels.

## Step 3 — Classify (LLM, batched)

- Included studies mapped to `design` (single) + `outcomes[]` (multi-label) + `population` and `geography` (single each, `unclear` permitted and preferred over a guess — per ADR-009 these drive cell coverage state) against `taxonomy_vN` definitions, which are injected into the prompt *from the taxonomy file* — never paraphrased in the prompt template, so a taxonomy edit by Rosalie changes model behavior with zero code change.
- Output validated against JSON Schema (see `03-engineering/api-contracts.md`); invalid records re-asked once, then quarantined to a `needs_review` bucket rather than dropped silently.
- Failure modes: plausible misclassification (claims analysis labeled cohort; PRO endpoints missed when secondary); and population/geography inferred from author affiliation rather than the study population — a common and dangerous shortcut, since a US-authored paper on a European registry is non-US evidence. Prompt must say so explicitly. Eval: per-cell classification accuracy; confusion matrix by design type; population/geography accuracy scored separately.

## Step 4 — Synthesize (LLM, single call)

- Input: the assembled matrix counts + zero-cells + payer-gap rows (ADR-010) + study titles. Payer gaps are named as such in the narrative — "no claims-based evidence exists for X" is the sentence a managed-care audience acts on, and it outranks a generic empty cell when selecting the top 3. Output: one gap narrative `{q, why, d}` per ranked candidate cell, at most 3 and possibly none (no model call at zero), constrained to designs the user can actually execute.

  **Free, public data only** (ADR-015). A run may carry a free-text `analyst_note`, but the
  default and the assumption is data anyone can reach: surveys and discrete-choice experiments, chart review at
  a practice site, publicly available datasets (MEPS, NHANES, CMS public use files, FDA FAERS),
  registry secondary analysis, and structured literature synthesis. A narrative that requires
  MarketScan or Optum is a failed output, not an aspirational one — this is a prompt
  constraint with a fixture test, because the failure looks perfectly plausible on the page.
A narrative must name a *specific* dataset and population, never "use claims data." Designs
  requiring a licensed database (MarketScan, Optum, institutional EHR) are failed outputs — see
  `03-engineering/data-resources.md`. Holding this apart from the map matters regardless: a
  dataset makes a gap **addressable**, never filled.
- This is the only step whose output is prose, and the only step where "quality" is partly subjective — evaluated by expert rating (Rosalie scores usefulness 1–5), not exact match.

## Prompting conventions

- All prompts live in `prompts/` as versioned files with a changelog header; prompt hash stored in run provenance.
- Structured outputs: compact keys, explicit "complete valid JSON, fewer records over truncation" instruction, salvage parser as last resort (ADR-003). Max-token budgets sized per batch with 40% headroom.
- Temperature 0 for screen/classify; default for synthesize.
